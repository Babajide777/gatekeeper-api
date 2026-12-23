import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { RATE_LIMITS } from '../../src/middleware/rate-limit.js';
import { buildTestApp, TEST_JWT_SECRET, TEST_REDIS_URL, testPrisma } from '../helpers/app.js';
import { resetDatabase } from '../helpers/db.js';

const prisma = testPrisma;
const ada = { email: 'ada@example.com', name: 'Ada', password: 'analytical-engine-1843' };

/** Rate limiting on, and one trusted proxy hop so X-Forwarded-For sets req.ip. */
function limitedApp(overrides: Record<string, string> = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ??
      'postgresql://gatekeeper:gatekeeper@localhost:5432/gatekeeper_test',
    JWT_ACCESS_SECRET: TEST_JWT_SECRET,
    REDIS_URL: TEST_REDIS_URL,
    TRUST_PROXY: '1',
    ...overrides,
  });
  return buildTestApp({ config }).app;
}

const from = (ip: string) => ({ 'x-forwarded-for': ip });

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('rate limiting', () => {
  it('returns 429 RATE_LIMITED in the error envelope with standard headers', async () => {
    const app = limitedApp();
    const { limit } = RATE_LIMITS.email;

    for (let i = 0; i < limit; i += 1) {
      await request(app)
        .post('/api/v1/auth/forgot-password')
        .set(from('203.0.113.1'))
        .send({ email: 'x@example.com' })
        .expect(202);
    }
    const res = await request(app)
      .post('/api/v1/auth/forgot-password')
      .set(from('203.0.113.1'))
      .send({ email: 'x@example.com' })
      .expect(429);

    expect(res.body.error).toMatchObject({ code: 'RATE_LIMITED', requestId: expect.any(String) });
    expect(res.headers['retry-after']).toMatch(/^\d+$/);
    // Every limiter on the route reports its policy; this one is exhausted.
    expect(res.headers['ratelimit-policy']).toMatch(new RegExp(`"email"; q=${limit}; w=3600`));
    expect(res.headers.ratelimit).toMatch(/"email"; r=0/);
  });

  it('counts each client IP separately', async () => {
    const app = limitedApp();
    for (let i = 0; i < RATE_LIMITS.email.limit; i += 1) {
      await request(app)
        .post('/api/v1/auth/forgot-password')
        .set(from('203.0.113.1'))
        .send({ email: 'x@example.com' });
    }
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .set(from('203.0.113.1'))
      .send({ email: 'x@example.com' })
      .expect(429);
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .set(from('198.51.100.9'))
      .send({ email: 'x@example.com' })
      .expect(202);
  });

  it('ignores X-Forwarded-For when no proxy is trusted, so clients cannot spoof their IP', async () => {
    const app = limitedApp({ TRUST_PROXY: 'false' });
    for (let i = 0; i < RATE_LIMITS.email.limit; i += 1) {
      await request(app)
        .post('/api/v1/auth/forgot-password')
        .set(from(`10.0.0.${i}`))
        .send({ email: 'x@example.com' });
    }
    // Every request really came from the same socket, so the fake IPs don't help.
    await request(app)
      .post('/api/v1/auth/forgot-password')
      .set(from('10.0.0.99'))
      .send({ email: 'x@example.com' })
      .expect(429);
  });

  it('locks an account after repeated failed logins, from any IP', async () => {
    const app = limitedApp();
    await request(app).post('/api/v1/auth/signup').send(ada).expect(201);
    await prisma.user.update({
      where: { email: ada.email },
      data: { emailVerifiedAt: new Date() },
    });

    // Each failure comes from a different IP, as in a distributed attack.
    for (let i = 0; i < RATE_LIMITS.loginAccount.limit; i += 1) {
      await request(app)
        .post('/api/v1/auth/login')
        .set(from(`192.0.2.${i}`))
        .send({ email: ada.email, password: 'wrong-password-123' })
        .expect(401);
    }

    // Now even the right password is refused for this account...
    await request(app)
      .post('/api/v1/auth/login')
      .set(from('192.0.2.200'))
      .send({ email: ' ADA@example.com', password: ada.password })
      .expect(429);

    // ...while other accounts from the same IPs are unaffected.
    await request(app)
      .post('/api/v1/auth/signup')
      .send({ ...ada, email: 'grace@example.com' })
      .expect(201);
    await prisma.user.update({
      where: { email: 'grace@example.com' },
      data: { emailVerifiedAt: new Date() },
    });
    await request(app)
      .post('/api/v1/auth/login')
      .set(from('192.0.2.0'))
      .send({ email: 'grace@example.com', password: ada.password })
      .expect(200);
  });

  it('never counts successful logins against the account', async () => {
    const app = limitedApp();
    await request(app).post('/api/v1/auth/signup').send(ada).expect(201);
    await prisma.user.update({
      where: { email: ada.email },
      data: { emailVerifiedAt: new Date() },
    });

    for (let i = 0; i < RATE_LIMITS.loginAccount.limit + 3; i += 1) {
      await request(app)
        .post('/api/v1/auth/login')
        .set(from(`192.0.2.${i}`))
        .send({ email: ada.email, password: ada.password })
        .expect(200);
    }
  });

  it('caps login attempts per IP across all accounts', async () => {
    const app = limitedApp();
    for (let i = 0; i < RATE_LIMITS.login.limit; i += 1) {
      await request(app)
        .post('/api/v1/auth/login')
        .set(from('203.0.113.50'))
        .send({ email: `user${i}@example.com`, password: 'whatever-password' })
        .expect(401);
    }
    await request(app)
      .post('/api/v1/auth/login')
      .set(from('203.0.113.50'))
      .send({ email: 'another@example.com', password: 'whatever-password' })
      .expect(429);
  });

  it('caps signups per IP', async () => {
    const app = limitedApp();
    for (let i = 0; i < RATE_LIMITS.signup.limit; i += 1) {
      await request(app)
        .post('/api/v1/auth/signup')
        .set(from('203.0.113.7'))
        .send({ ...ada, email: `user${i}@example.com` })
        .expect(201);
    }
    await request(app)
      .post('/api/v1/auth/signup')
      .set(from('203.0.113.7'))
      .send({ ...ada, email: 'one-more@example.com' })
      .expect(429);
  });

  it('leaves health probes unlimited', async () => {
    const app = limitedApp();
    for (let i = 0; i < RATE_LIMITS.api.limit + 5; i += 1) {
      await request(app).get('/health').expect(200);
    }
  });

  it('can be switched off', async () => {
    const app = limitedApp({ RATE_LIMIT_ENABLED: 'false' });
    for (let i = 0; i < RATE_LIMITS.email.limit + 2; i += 1) {
      await request(app)
        .post('/api/v1/auth/forgot-password')
        .send({ email: 'x@example.com' })
        .expect(202);
    }
  });
});
