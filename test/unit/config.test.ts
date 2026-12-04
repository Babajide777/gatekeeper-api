import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

describe('loadConfig', () => {
  it('applies defaults for an empty environment', () => {
    const config = loadConfig({});
    expect(config.env).toBe('development');
    expect(config.server).toEqual({ host: '0.0.0.0', port: 4000, shutdownTimeoutMs: 10_000 });
    expect(config.log).toEqual({ level: 'info', pretty: true });
  });

  it('coerces numeric strings from the environment', () => {
    const config = loadConfig({ PORT: '8080', SHUTDOWN_TIMEOUT_MS: '2500' });
    expect(config.server.port).toBe(8080);
    expect(config.server.shutdownTimeoutMs).toBe(2500);
  });

  it('silences logs under test and disables pretty output outside development', () => {
    expect(loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'debug' }).log.level).toBe('silent');
    const prod = loadConfig({ NODE_ENV: 'production' });
    expect(prod.isProduction).toBe(true);
    expect(prod.log.pretty).toBe(false);
  });

  it.each([
    ['PORT', 'not-a-number'],
    ['PORT', '70000'],
    ['NODE_ENV', 'staging'],
    ['LOG_LEVEL', 'verbose'],
    ['SHUTDOWN_TIMEOUT_MS', '-1'],
  ])('rejects invalid %s=%s with a readable error', (key, value) => {
    expect(() => loadConfig({ [key]: value })).toThrow(ConfigError);
    expect(() => loadConfig({ [key]: value })).toThrow(key);
  });

  it('returns a frozen object', () => {
    const config = loadConfig({});
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.server)).toBe(true);
  });
});
