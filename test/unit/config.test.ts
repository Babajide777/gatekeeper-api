import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

const DATABASE_URL = 'postgresql://user:pass@localhost:5432/app';
const JWT_ACCESS_SECRET = 'x'.repeat(32);
/** The minimum environment the app accepts: just the required variables. */
const REDIS_URL = 'redis://localhost:6379';
const required = { DATABASE_URL, JWT_ACCESS_SECRET, REDIS_URL };

describe('loadConfig', () => {
  it('applies defaults for an empty environment', () => {
    const config = loadConfig(required);
    expect(config.env).toBe('development');
    expect(config.server).toEqual({ host: '0.0.0.0', port: 4000, shutdownTimeoutMs: 10_000 });
    expect(config.log).toEqual({ level: 'info', pretty: true });
    expect(config.database).toEqual({ url: DATABASE_URL, poolMax: 10 });
    expect(config.auth).toEqual({
      accessTokenSecret: JWT_ACCESS_SECRET,
      issuer: 'gatekeeper-api',
      audience: 'gatekeeper-api',
      accessTokenTtlSeconds: 900,
      refreshTokenTtlSeconds: 7 * 24 * 60 * 60,
      secureCookies: false,
    });
  });

  it('derives mail, frontend and worker settings with sensible defaults', () => {
    const config = loadConfig({ ...required, FRONTEND_URL: 'https://app.example.com/' });
    expect(config.frontendUrl).toBe('https://app.example.com');
    expect(config.mail).toMatchObject({ host: 'localhost', port: 1025, secure: false });
    expect(config.emailVerificationTtlSeconds).toBe(24 * 60 * 60);
    expect(config.passwordResetTtlSeconds).toBe(30 * 60);
    expect(config.worker).toEqual({ concurrency: 5, port: 4001 });
    expect(config.http.trustProxy).toBe(false);
  });

  it('defaults CORS to the frontend origin and parses an explicit list', () => {
    expect(loadConfig(required).http.corsOrigins).toEqual(['http://localhost:3000']);
    expect(
      loadConfig({
        ...required,
        CORS_ORIGINS: 'https://app.example.com, https://admin.example.com/',
      }).http.corsOrigins,
    ).toEqual(['https://app.example.com', 'https://admin.example.com']);
  });

  it.each(['app.example.com', 'https://app.example.com/path', 'ftp://files.example.com'])(
    'rejects CORS origin %s',
    (origin) => {
      expect(() => loadConfig({ ...required, CORS_ORIGINS: origin })).toThrow('CORS_ORIGINS');
    },
  );

  it.each([
    ['false', false],
    ['true', true],
    ['1', 1],
    ['loopback', 'loopback'],
  ])('parses TRUST_PROXY=%s', (value, expected) => {
    expect(loadConfig({ ...required, TRUST_PROXY: value }).http.trustProxy).toBe(expected);
  });

  it('enables rate limiting by default', () => {
    expect(loadConfig(required).http.rateLimitEnabled).toBe(true);
    expect(loadConfig({ ...required, RATE_LIMIT_ENABLED: 'false' }).http.rateLimitEnabled).toBe(
      false,
    );
  });

  it('sends cookies over HTTPS only in production', () => {
    expect(loadConfig({ ...required, NODE_ENV: 'production' }).auth.secureCookies).toBe(true);
  });

  it('coerces numeric strings from the environment', () => {
    const config = loadConfig({ ...required, PORT: '8080', SHUTDOWN_TIMEOUT_MS: '2500' });
    expect(config.server.port).toBe(8080);
    expect(config.server.shutdownTimeoutMs).toBe(2500);
  });

  it('silences logs under test and disables pretty output outside development', () => {
    expect(loadConfig({ ...required, NODE_ENV: 'test', LOG_LEVEL: 'debug' }).log.level).toBe(
      'silent',
    );
    const prod = loadConfig({ ...required, NODE_ENV: 'production' });
    expect(prod.isProduction).toBe(true);
    expect(prod.log.pretty).toBe(false);
  });

  it.each(['DATABASE_URL', 'JWT_ACCESS_SECRET', 'REDIS_URL'])('requires %s', (key) => {
    const env = Object.fromEntries(Object.entries(required).filter(([k]) => k !== key));
    expect(() => loadConfig(env)).toThrow(key);
  });

  it.each([
    ['DATABASE_URL', 'mysql://user:pass@localhost/app'],
    ['DATABASE_URL', 'not a url'],
    ['DATABASE_POOL_MAX', '0'],
    ['JWT_ACCESS_SECRET', 'too-short'],
    ['REDIS_URL', 'http://localhost:6379'],
    ['FRONTEND_URL', 'not-a-url'],
    ['SMTP_PORT', '0'],
    ['SMTP_SECURE', 'maybe'],
    ['PASSWORD_RESET_TTL_MINUTES', '1'],
    ['ACCESS_TOKEN_TTL_SECONDS', '10'],
    ['REFRESH_TOKEN_TTL_DAYS', '0'],
    ['PORT', 'not-a-number'],
    ['PORT', '70000'],
    ['NODE_ENV', 'staging'],
    ['LOG_LEVEL', 'verbose'],
    ['SHUTDOWN_TIMEOUT_MS', '-1'],
  ])('rejects invalid %s=%s with a readable error', (key, value) => {
    expect(() => loadConfig({ ...required, [key]: value })).toThrow(ConfigError);
    expect(() => loadConfig({ ...required, [key]: value })).toThrow(key);
  });

  it('returns a frozen object', () => {
    const config = loadConfig(required);
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.server)).toBe(true);
    expect(Object.isFrozen(config.database)).toBe(true);
  });
});
