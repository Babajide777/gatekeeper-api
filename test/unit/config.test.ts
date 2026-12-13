import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

const DATABASE_URL = 'postgresql://user:pass@localhost:5432/app';
const JWT_ACCESS_SECRET = 'x'.repeat(32);
/** The minimum environment the app accepts: just the required variables. */
const required = { DATABASE_URL, JWT_ACCESS_SECRET };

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

  it.each(['DATABASE_URL', 'JWT_ACCESS_SECRET'])('requires %s', (key) => {
    const env = Object.fromEntries(Object.entries(required).filter(([k]) => k !== key));
    expect(() => loadConfig(env)).toThrow(key);
  });

  it.each([
    ['DATABASE_URL', 'mysql://user:pass@localhost/app'],
    ['DATABASE_URL', 'not a url'],
    ['DATABASE_POOL_MAX', '0'],
    ['JWT_ACCESS_SECRET', 'too-short'],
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
