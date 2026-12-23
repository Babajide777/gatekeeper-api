import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  authTokensResponseSchema,
  userResponseSchema,
} from '../../src/modules/auth/auth.openapi.js';
import { REFRESH_COOKIE } from '../../src/modules/auth/auth.router.js';
import { hashRefreshToken } from '../../src/modules/auth/tokens.js';
import { createAuthService } from '../../src/modules/auth/auth.service.js';
import { createTokenService } from '../../src/modules/auth/tokens.js';
import { buildTestApp, testConfig, testLogger, testPrisma } from '../helpers/app.js';
import { createFakeEmailJobs } from '../helpers/fakes.js';
import { getSetCookie } from '../helpers/cookies.js';
import { resetDatabase } from '../helpers/db.js';

const prisma = testPrisma;
const { app } = buildTestApp();

const ada = { email: 'Ada@Example.com', name: 'Ada Lovelace', password: 'analytical-engine-1843' };

beforeEach(async () => {
  await resetDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

function signup(body: object = ada) {
  return request(app).post('/api/v1/auth/signup').send(body);
}

/** Signs up and marks the email verified, as if the user clicked the link. */
async function signupVerified(body: { email: string } = ada) {
  const res = await signup(body).expect(201);
  await prisma.user.update({
    where: { id: res.body.data.user.id },
    data: { emailVerifiedAt: new Date() },
  });
  return res;
}

async function login(credentials = { email: ada.email, password: ada.password }) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('user-agent', 'vitest-agent')
    .send(credentials);
  return { res, refreshToken: getSetCookie(res, REFRESH_COOKIE)?.value };
}

function refresh(refreshToken: string) {
  return request(app)
    .post('/api/v1/auth/refresh')
    .set('cookie', `${REFRESH_COOKIE}=${refreshToken}`);
}

function me(accessToken: string) {
  return request(app).get('/api/v1/auth/me').set('authorization', `Bearer ${accessToken}`);
}

describe('POST /api/v1/auth/signup', () => {
  it('creates a user with a normalised email and returns only public fields', async () => {
    const res = await signup().expect(201);

    expect(res.body).toEqual({ data: { user: expect.any(Object) } });
    expect(res.body.data.user).toEqual({
      id: expect.any(String),
      email: 'ada@example.com',
      name: 'Ada Lovelace',
      role: 'USER',
      emailVerifiedAt: null,
      createdAt: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
    // Contract: the response matches what the API docs promise.
    userResponseSchema.parse(res.body);

    const stored = await prisma.user.findUniqueOrThrow({ where: { email: 'ada@example.com' } });
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
  });

  it('rejects a duplicate email regardless of case with 409', async () => {
    await signup().expect(201);
    const res = await signup({ ...ada, email: '  ADA@example.COM ' }).expect(409);
    expect(res.body.error.code).toBe('CONFLICT');
  });

  it('handles simultaneous signups for the same email without a 500', async () => {
    const results = await Promise.all([signup(), signup(), signup()]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });

  it.each([
    ['a short password', { ...ada, password: 'short' }, 'password'],
    ['an invalid email', { ...ada, email: 'not-an-email' }, 'email'],
    ['a blank name', { ...ada, name: '   ' }, 'name'],
    ['a missing body', undefined, undefined],
  ])('rejects %s with 400 VALIDATION_ERROR', async (_label, body, field) => {
    const res = await request(app).post('/api/v1/auth/signup').send(body).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    if (field) expect(res.body.error.details[0].path).toEqual([field]);
  });

  it('never assigns a role from the request body', async () => {
    const res = await signup({ ...ada, role: 'ADMIN' }).expect(201);
    expect(res.body.data.user.role).toBe('USER');
  });
});

describe('POST /api/v1/auth/login', () => {
  beforeEach(async () => {
    await signupVerified();
  });

  it('returns an access token and sets a hardened refresh cookie', async () => {
    const { res, refreshToken } = await login();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      data: {
        user: expect.objectContaining({ email: 'ada@example.com', role: 'USER' }),
        accessToken: expect.any(String),
        tokenType: 'Bearer',
        expiresIn: 900,
      },
    });
    expect(res.body.data).not.toHaveProperty('refreshToken');
    // Contract: the response matches what the API docs promise.
    authTokensResponseSchema.parse(res.body);

    const cookie = getSetCookie(res, REFRESH_COOKIE);
    expect(refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie?.attributes).toMatchObject({
      httponly: true,
      samesite: 'Strict',
      path: '/api/v1/auth',
    });
    expect(cookie?.attributes.expires).toBeDefined();
  });

  it('stores only a hash of the refresh token, with client details', async () => {
    const { refreshToken } = await login();
    const session = await prisma.session.findFirstOrThrow();

    expect(session.tokenHash).toBe(hashRefreshToken(refreshToken!));
    expect(session.tokenHash).not.toContain(refreshToken);
    expect(session.userAgent).toBe('vitest-agent');
    expect(session.ip).toBeTruthy();
  });

  it('accepts the email in any case and records the login time', async () => {
    const { res } = await login({ email: ' ADA@EXAMPLE.COM', password: ada.password });
    expect(res.status).toBe(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'ada@example.com' } });
    expect(user.lastLoginAt).toBeInstanceOf(Date);
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    const wrongPassword = await login({ email: ada.email, password: 'wrong-password-123' });
    const unknownEmail = await login({ email: 'nobody@example.com', password: ada.password });

    for (const { res } of [wrongPassword, unknownEmail]) {
      expect(res.status).toBe(401);
      expect(res.body.error).toMatchObject({
        code: 'INVALID_CREDENTIALS',
        message: 'Email or password is incorrect',
      });
      expect(getSetCookie(res, REFRESH_COOKIE)).toBeUndefined();
    }
  });

  it('starts a separate session family for every login', async () => {
    await login();
    await login();
    const families = await prisma.session.findMany({ select: { familyId: true } });
    expect(new Set(families.map((s) => s.familyId)).size).toBe(2);
  });
});

describe('GET /api/v1/auth/me', () => {
  it('returns the caller for a valid access token', async () => {
    await signupVerified();
    const { res } = await login();
    const meRes = await me(res.body.data.accessToken).expect(200);
    userResponseSchema.parse(meRes.body);
    expect(meRes.body.data.user).toMatchObject({ email: 'ada@example.com', name: 'Ada Lovelace' });
  });

  it('requires a bearer token', async () => {
    const res = await request(app).get('/api/v1/auth/me').expect(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(res.headers['www-authenticate']).toBe('Bearer');
  });

  it('rejects an invalid token and says so in WWW-Authenticate', async () => {
    const res = await me('not-a-real-token').expect(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
    expect(res.headers['www-authenticate']).toBe('Bearer error="invalid_token"');
  });

  it('rejects a valid token whose user no longer exists', async () => {
    await signupVerified();
    const { res } = await login();
    await prisma.user.deleteMany();
    await me(res.body.data.accessToken).expect(401);
  });
});

describe('POST /api/v1/auth/refresh', () => {
  beforeEach(async () => {
    await signupVerified();
  });

  it('rotates: issues a new pair and invalidates the old refresh token', async () => {
    const { refreshToken: first } = await login();

    const res = await refresh(first!).expect(200);
    const second = getSetCookie(res, REFRESH_COOKIE)?.value;

    authTokensResponseSchema.parse(res.body);
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    await me(res.body.data.accessToken).expect(200);

    const sessions = await prisma.session.findMany({ orderBy: { createdAt: 'asc' } });
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({ revokedReason: 'ROTATED' });
    expect(sessions[1]).toMatchObject({ revokedAt: null, familyId: sessions[0]!.familyId });
  });

  it('detects reuse of a rotated token and revokes the whole family', async () => {
    const { refreshToken: stolen } = await login();
    const rotated = await refresh(stolen!).expect(200);
    const legitimate = getSetCookie(rotated, REFRESH_COOKIE)!.value;

    // The attacker replays the old token...
    const replay = await refresh(stolen!).expect(401);
    expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // ...which also locks out the token the legitimate client holds.
    await refresh(legitimate).expect(401);
    const live = await prisma.session.count({ where: { revokedAt: null } });
    expect(live).toBe(0);
  });

  it('only lets one of two concurrent refreshes with the same token succeed', async () => {
    const { refreshToken } = await login();
    const results = await Promise.all([refresh(refreshToken!), refresh(refreshToken!)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  });

  it('resolves a refresh that loses the race to rotate as reuse', async () => {
    // Deterministically reproduce two refreshes in the same instant: the token
    // is rotated by "someone else" after this request has read it as live but
    // before it claims it.
    const { refreshToken } = await login();
    const racing = prisma.$extends({
      query: {
        session: {
          async findUnique({ args, query }) {
            const row = await query(args);
            await prisma.session.updateMany({
              where: { tokenHash: args.where.tokenHash ?? '' },
              data: { revokedAt: new Date(), revokedReason: 'ROTATED' },
            });
            return row;
          },
        },
      },
    }) as unknown as typeof prisma;
    const auth = createAuthService({
      prisma: racing,
      config: testConfig,
      tokens: createTokenService(testConfig),
      logger: testLogger,
      emailJobs: createFakeEmailJobs().emailJobs,
      users: { invalidate: () => Promise.resolve() },
    });

    await expect(auth.refresh(refreshToken!, {})).rejects.toMatchObject({
      code: 'REFRESH_TOKEN_REUSED',
    });
    await expect(prisma.session.count({ where: { revokedAt: null } })).resolves.toBe(0);
    const reasons = await prisma.session.findMany({ select: { revokedReason: true } });
    expect(reasons.map((r) => r.revokedReason)).toEqual(['ROTATED']);
  });

  it('leaves other logins untouched when one family is revoked', async () => {
    const { refreshToken: laptop } = await login();
    const { refreshToken: phone } = await login();

    await refresh(laptop!).expect(200);
    await refresh(laptop!).expect(401); // reuse on the laptop's family

    await refresh(phone!).expect(200);
  });

  it('rejects an expired refresh token', async () => {
    const { refreshToken } = await login();
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await refresh(refreshToken!).expect(401);
    expect(res.body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('rejects a missing or unknown token and clears the cookie', async () => {
    const missing = await request(app).post('/api/v1/auth/refresh').expect(401);
    const unknown = await refresh('made-up-token').expect(401);

    for (const res of [missing, unknown]) {
      expect(res.body.error.code).toBe('INVALID_REFRESH_TOKEN');
      expect(getSetCookie(res, REFRESH_COOKIE)?.value).toBe('');
    }
  });
});

describe('logout', () => {
  beforeEach(async () => {
    await signupVerified();
  });

  it('revokes the current session and clears the cookie', async () => {
    const { refreshToken } = await login();

    const res = await request(app)
      .post('/api/v1/auth/logout')
      .set('cookie', `${REFRESH_COOKIE}=${refreshToken!}`)
      .expect(204);

    expect(getSetCookie(res, REFRESH_COOKIE)?.value).toBe('');
    const session = await prisma.session.findFirstOrThrow();
    expect(session.revokedReason).toBe('LOGOUT');

    // A logged-out token is simply invalid, not treated as theft.
    const after = await refresh(refreshToken!).expect(401);
    expect(after.body.error.code).toBe('INVALID_REFRESH_TOKEN');
  });

  it('is idempotent and succeeds without a cookie', async () => {
    await request(app).post('/api/v1/auth/logout').expect(204);
  });

  it('logout-all revokes every session for the user only', async () => {
    const first = await login();
    const second = await login();

    await signupVerified({ ...ada, email: 'grace@example.com' });
    const other = await login({ email: 'grace@example.com', password: ada.password });

    await request(app)
      .post('/api/v1/auth/logout-all')
      .set('authorization', `Bearer ${first.res.body.data.accessToken}`)
      .expect(204);

    await refresh(first.refreshToken!).expect(401);
    await refresh(second.refreshToken!).expect(401);
    await refresh(other.refreshToken!).expect(200);
  });

  it('logout-all requires authentication', async () => {
    await request(app).post('/api/v1/auth/logout-all').expect(401);
  });
});
