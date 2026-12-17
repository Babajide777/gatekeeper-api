import request, { type Response } from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/lib/password.js';
import { createTokenService } from '../../src/modules/auth/tokens.js';
import { userPageResponseSchema } from '../../src/modules/users/users.openapi.js';
import { buildTestApp, testConfig, testPrisma } from '../helpers/app.js';
import { resetDatabase } from '../helpers/db.js';

const prisma = testPrisma;
const { app, cache } = buildTestApp();
const tokens = createTokenService(testConfig);

let adminToken: string;
let userToken: string;

async function tokenFor(email: string, role: 'USER' | 'ADMIN') {
  const user = await prisma.user.create({
    data: { email, name: role, passwordHash: 'x', role, emailVerifiedAt: new Date() },
  });
  return tokens.signAccessToken({
    userId: user.id,
    role,
    sessionId: '00000000-0000-7000-8000-000000000000',
  });
}

/** Creates `n` users with distinct, increasing creation times. */
async function seedUsers(n: number) {
  const base = Date.now() - 60 * 60 * 1000;
  await prisma.user.createMany({
    data: Array.from({ length: n }, (_, i) => ({
      email: `user${String(i).padStart(2, '0')}@example.com`,
      name: `User ${i}`,
      passwordHash: 'x',
      createdAt: new Date(base + i * 1000),
    })),
  });
}

interface PageBody {
  data: { id: string; email: string }[];
  meta: { limit: number; nextCursor: string | null };
}
const page = (res: { body: unknown }) => res.body as PageBody;

const list = (query = '', token = adminToken) =>
  request(app).get(`/api/v1/users${query}`).set('authorization', `Bearer ${token}`);

beforeEach(async () => {
  await resetDatabase(prisma);
  cache.clear();
  cache.setFailing(false);
  adminToken = await tokenFor('admin@example.com', 'ADMIN');
  userToken = await tokenFor('regular@example.com', 'USER');
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('GET /api/v1/users: access', () => {
  it('requires authentication', async () => {
    await request(app).get('/api/v1/users').expect(401);
  });

  it('is forbidden to non-admins', async () => {
    const res = await list('', userToken).expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('is allowed for admins and matches the documented schema', async () => {
    const res = await list().expect(200);
    userPageResponseSchema.parse(res.body);
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
  });
});

describe('GET /api/v1/users: pagination', () => {
  it('returns newest first', async () => {
    await seedUsers(3);
    const res = await list().expect(200);
    const emails = page(res).data.map((u) => u.email);
    // The two token users were created last, so they come first.
    expect(emails.slice(2)).toEqual([
      'user02@example.com',
      'user01@example.com',
      'user00@example.com',
    ]);
  });

  it('walks every user exactly once across pages', async () => {
    await seedUsers(23); // + 2 token users = 25
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;

    do {
      const res: Response = await list(`?limit=10${cursor ? `&cursor=${cursor}` : ''}`).expect(200);
      seen.push(...page(res).data.map((u) => u.id));
      cursor = page(res).meta.nextCursor;
      pages += 1;
    } while (cursor);

    expect(pages).toBe(3);
    expect(seen).toHaveLength(25);
    expect(new Set(seen).size).toBe(25);
  });

  it('breaks ties between identical creation times by id', async () => {
    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    await prisma.user.deleteMany();
    await prisma.user.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({
        email: `same${i}@example.com`,
        name: 'Same',
        passwordHash: 'x',
        createdAt,
      })),
    });
    adminToken = await tokenFor('admin@example.com', 'ADMIN');

    const first = await list('?limit=3').expect(200);
    const second = await list(`?limit=3&cursor=${first.body.meta.nextCursor}`).expect(200);
    const ids = [...page(first).data, ...page(second).data].map((u) => u.id);
    expect(new Set(ids).size).toBe(6);
  });

  it('returns a null cursor on the last page', async () => {
    const res = await list('?limit=100').expect(200);
    expect(res.body.meta).toEqual({ limit: 100, nextCursor: null });
  });

  it.each([
    ['?limit=0', 'VALIDATION_ERROR'],
    ['?limit=101', 'VALIDATION_ERROR'],
    ['?cursor=garbage', 'INVALID_CURSOR'],
  ])('rejects %s with 400 %s', async (query, code) => {
    const res = await list(query).expect(400);
    expect(res.body.error.code).toBe(code);
  });
});

describe('GET /api/v1/users: caching', () => {
  it('serves the second identical request from the cache', async () => {
    const first = await list().expect(200);
    const second = await list().expect(200);
    expect(first.headers['x-cache']).toBe('MISS');
    expect(second.headers['x-cache']).toBe('HIT');
    expect(second.body).toEqual(first.body);
  });

  it('caches each page separately', async () => {
    await seedUsers(5);
    const page1 = await list('?limit=2').expect(200);
    const page2 = await list(`?limit=2&cursor=${page1.body.meta.nextCursor}`).expect(200);
    expect(page2.headers['x-cache']).toBe('MISS');
    expect(page2.body.data[0].id).not.toBe(page1.body.data[0].id);
  });

  it('a signup invalidates the cache, so the new user appears immediately', async () => {
    await list().expect(200);
    await request(app)
      .post('/api/v1/auth/signup')
      .send({ email: 'new@example.com', name: 'New', password: 'a-long-enough-password' })
      .expect(201);

    const res = await list().expect(200);
    expect(res.headers['x-cache']).toBe('MISS');
    expect(res.body.data[0].email).toBe('new@example.com');
  });

  it('still works from the database when the cache is down', async () => {
    cache.setFailing(true);
    const res = await list().expect(200);
    expect(res.headers['x-cache']).toBe('MISS');
    expect(res.body.data).toHaveLength(2);
  });
});

describe('admin login end to end', () => {
  it('an admin can log in and list users with the real access token', async () => {
    await prisma.user.update({
      where: { email: 'admin@example.com' },
      data: { passwordHash: await hashPassword('admin-password-123') },
    });
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@example.com', password: 'admin-password-123' })
      .expect(200);
    await list('', login.body.data.accessToken).expect(200);
  });
});
