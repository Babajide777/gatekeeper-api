import { once } from 'node:events';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { createRedisCache, type Cache } from '../../src/lib/cache.js';
import { createRedis, type Redis } from '../../src/lib/redis.js';
import { TEST_JWT_SECRET, testLogger } from '../helpers/app.js';
import { TEST_DATABASE_URL } from '../helpers/env.js';

/** The real Redis cache. Uses database 14 so it never touches the queue tests' data. */
const REDIS_URL = (process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15').replace(
  /\/\d+$/,
  '/14',
);

let redis: Redis | undefined;
let cache: Cache;

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DATABASE_URL,
    JWT_ACCESS_SECRET: TEST_JWT_SECRET,
    REDIS_URL,
  });
  redis = createRedis(config, testLogger, 'producer');
  if (redis.status !== 'ready') await once(redis, 'ready');
  cache = createRedisCache(redis, testLogger);
});

beforeEach(async () => {
  await redis!.flushdb();
});

afterAll(async () => {
  await redis?.quit();
});

describe('Redis cache', () => {
  it('round-trips JSON values', async () => {
    await cache.set('users', 'list:20:first', { users: [{ id: 'a' }], meta: { limit: 20 } }, 60);
    await expect(cache.get('users', 'list:20:first')).resolves.toEqual({
      users: [{ id: 'a' }],
      meta: { limit: 20 },
    });
  });

  it('misses for unknown keys', async () => {
    await expect(cache.get('users', 'nothing')).resolves.toBeUndefined();
  });

  it('sets a TTL on every entry', async () => {
    await cache.set('users', 'k', 1, 60);
    const [key] = await redis!.keys('cache:users:v*:k');
    const ttl = await redis!.ttl(key!);
    expect(ttl).toBeGreaterThan(55);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it('expires entries after their TTL', async () => {
    await cache.set('users', 'short', 'value', 1);
    await new Promise((r) => setTimeout(r, 1_100));
    await expect(cache.get('users', 'short')).resolves.toBeUndefined();
  });

  it('invalidates a whole namespace at once without touching others', async () => {
    await cache.set('users', 'a', 1, 60);
    await cache.set('users', 'b', 2, 60);
    await cache.set('other', 'a', 3, 60);

    await cache.invalidate('users');

    await expect(cache.get('users', 'a')).resolves.toBeUndefined();
    await expect(cache.get('users', 'b')).resolves.toBeUndefined();
    await expect(cache.get('other', 'a')).resolves.toBe(3);
  });

  it('serves new entries after an invalidation', async () => {
    await cache.set('users', 'a', 'old', 60);
    await cache.invalidate('users');
    await cache.set('users', 'a', 'new', 60);
    await expect(cache.get('users', 'a')).resolves.toBe('new');
  });
});
