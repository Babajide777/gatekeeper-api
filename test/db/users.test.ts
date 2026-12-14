import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { seedAdmin } from '../../prisma/seed.js';
import { loadConfig } from '../../src/config/env.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { verifyPassword } from '../../src/lib/password.js';
import { createPrisma, databaseReadinessCheck } from '../../src/lib/prisma.js';
import { TEST_JWT_SECRET, TEST_REDIS_URL, testLogger } from '../helpers/app.js';
import { createTestPrisma, resetDatabase } from '../helpers/db.js';

const prisma = createTestPrisma();

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('users table', () => {
  it('applies defaults: UUIDv7 id, USER role, unverified, timestamps set', async () => {
    const user = await prisma.user.create({
      data: { email: 'ada@example.com', name: 'Ada', passwordHash: 'x' },
    });

    expect(user.id).toMatch(UUID_V7);
    expect(user.role).toBe('USER');
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.createdAt).toBeInstanceOf(Date);
    expect(user.updatedAt).toBeInstanceOf(Date);
  });

  it('enforces unique emails at the database level', async () => {
    const data = { email: 'ada@example.com', name: 'Ada', passwordHash: 'x' };
    await prisma.user.create({ data });

    const duplicate = prisma.user.create({ data });
    await expect(duplicate).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    await expect(duplicate).rejects.toMatchObject({ code: 'P2002' });
  });

  it('generates time-ordered ids', async () => {
    const first = await prisma.user.create({
      data: { email: 'a@example.com', name: 'A', passwordHash: 'x' },
    });
    const second = await prisma.user.create({
      data: { email: 'b@example.com', name: 'B', passwordHash: 'x' },
    });
    expect(second.id > first.id).toBe(true);
  });
});

describe('seedAdmin', () => {
  const input = { email: '  Admin@Example.com ', password: 'a-strong-password', name: 'Admin' };

  it('creates a verified admin with a normalised email and hashed password', async () => {
    await expect(seedAdmin(prisma, input)).resolves.toBe('created');

    const admin = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@example.com' } });
    expect(admin.role).toBe('ADMIN');
    expect(admin.emailVerifiedAt).not.toBeNull();
    expect(admin.passwordHash).not.toContain(input.password);
    await expect(verifyPassword(admin.passwordHash, input.password)).resolves.toBe(true);
  });

  it('is idempotent and never overwrites an existing password', async () => {
    await seedAdmin(prisma, input);
    const before = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@example.com' } });

    await expect(seedAdmin(prisma, { ...input, password: 'a-different-password' })).resolves.toBe(
      'updated',
    );

    const after = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@example.com' } });
    expect(await prisma.user.count()).toBe(1);
    expect(after.passwordHash).toBe(before.passwordHash);
    expect(after.emailVerifiedAt).toEqual(before.emailVerifiedAt);
  });

  it('promotes an existing user to admin', async () => {
    await prisma.user.create({
      data: { email: 'admin@example.com', name: 'Someone', passwordHash: 'x' },
    });
    await seedAdmin(prisma, input);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'admin@example.com' } });
    expect(user.role).toBe('ADMIN');
  });
});

describe('databaseReadinessCheck', () => {
  it('resolves against a reachable database', async () => {
    await expect(databaseReadinessCheck(prisma)()).resolves.toBeUndefined();
  });

  it('rejects when the database is unreachable', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://nobody:nothing@127.0.0.1:1/missing_test',
      JWT_ACCESS_SECRET: TEST_JWT_SECRET,
      REDIS_URL: TEST_REDIS_URL,
    });
    const unreachable = createPrisma(config, testLogger);
    try {
      await expect(databaseReadinessCheck(unreachable)()).rejects.toThrow();
    } finally {
      await unreachable.$disconnect();
    }
  });
});
