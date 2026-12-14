import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import {
  createTokenService,
  generateRefreshToken,
  hashRefreshToken,
} from '../../src/modules/auth/tokens.js';
import { TEST_JWT_SECRET, TEST_REDIS_URL, testConfig } from '../helpers/app.js';

const tokens = createTokenService(testConfig);
const claims = { userId: 'user-1', role: 'USER' as const, sessionId: 'session-1' };
const key = new TextEncoder().encode(TEST_JWT_SECRET);

function configWith(overrides: Record<string, string>) {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: testConfig.database.url,
    JWT_ACCESS_SECRET: TEST_JWT_SECRET,
    REDIS_URL: TEST_REDIS_URL,
    ...overrides,
  });
}

describe('access tokens', () => {
  it('round-trips the claims', async () => {
    const token = await tokens.signAccessToken(claims);
    await expect(tokens.verifyAccessToken(token)).resolves.toEqual(claims);
  });

  it('sets subject, issuer, audience and a 15-minute expiry', async () => {
    const token = await tokens.signAccessToken(claims);
    const payload = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString());
    expect(payload).toMatchObject({
      sub: 'user-1',
      sid: 'session-1',
      role: 'USER',
      iss: 'gatekeeper-api',
      aud: 'gatekeeper-api',
    });
    expect(payload.exp - payload.iat).toBe(900);
  });

  it('rejects a token signed with a different secret', async () => {
    const other = createTokenService(configWith({ JWT_ACCESS_SECRET: 'y'.repeat(40) }));
    const token = await other.signAccessToken(claims);
    await expect(tokens.verifyAccessToken(token)).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
  });

  it('rejects a tampered payload', async () => {
    const [header, , signature] = (await tokens.signAccessToken(claims)).split('.');
    const forged = Buffer.from(JSON.stringify({ ...claims, role: 'ADMIN' })).toString('base64url');
    await expect(
      tokens.verifyAccessToken(`${header}.${forged}.${signature}`),
    ).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
  });

  it('rejects a token for another audience or issuer', async () => {
    const otherAudience = createTokenService(configWith({ JWT_AUDIENCE: 'another-api' }));
    const otherIssuer = createTokenService(configWith({ JWT_ISSUER: 'someone-else' }));
    for (const service of [otherAudience, otherIssuer]) {
      const token = await service.signAccessToken(claims);
      await expect(tokens.verifyAccessToken(token)).rejects.toMatchObject({
        code: 'INVALID_TOKEN',
      });
    }
  });

  it('reports expiry distinctly, so clients know to refresh', async () => {
    const expired = await new SignJWT({ role: 'USER', sid: 'session-1' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setIssuer('gatekeeper-api')
      .setAudience('gatekeeper-api')
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(key);
    await expect(tokens.verifyAccessToken(expired)).rejects.toMatchObject({
      statusCode: 401,
      code: 'TOKEN_EXPIRED',
    });
  });

  it('rejects the "none" algorithm', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(
      JSON.stringify({
        sub: 'user-1',
        sid: 's',
        role: 'ADMIN',
        iss: 'gatekeeper-api',
        aud: 'gatekeeper-api',
        iat: now,
        exp: now + 60,
      }),
    ).toString('base64url');
    await expect(tokens.verifyAccessToken(`${header}.${payload}.`)).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
    });
  });

  it('rejects an unknown role claim', async () => {
    const token = await new SignJWT({ role: 'SUPERUSER', sid: 'session-1' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setIssuer('gatekeeper-api')
      .setAudience('gatekeeper-api')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(key);
    await expect(tokens.verifyAccessToken(token)).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
  });

  it('rejects garbage', async () => {
    await expect(tokens.verifyAccessToken('not.a.jwt')).rejects.toMatchObject({
      code: 'INVALID_TOKEN',
    });
  });
});

describe('refresh tokens', () => {
  it('generates 256-bit url-safe tokens that never repeat', () => {
    const generated = new Set(Array.from({ length: 1000 }, generateRefreshToken));
    expect(generated.size).toBe(1000);
    for (const token of generated) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('hashes deterministically to 64 hex characters', () => {
    const token = generateRefreshToken();
    expect(hashRefreshToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRefreshToken(token)).toBe(hashRefreshToken(token));
    expect(hashRefreshToken(token)).not.toBe(hashRefreshToken(generateRefreshToken()));
  });
});
