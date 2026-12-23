import { describe, expect, it } from 'vitest';
import { createRedisCache } from '../../src/lib/cache.js';
import type { Redis } from '../../src/lib/redis.js';
import { testLogger } from '../helpers/app.js';

/** A Redis client whose every command fails, as during an outage. */
const brokenRedis = new Proxy(
  {},
  { get: () => () => Promise.reject(new Error('Connection is closed.')) },
) as unknown as Redis;

describe('Redis cache when Redis is unavailable', () => {
  const cache = createRedisCache(brokenRedis, testLogger);

  it('reads miss instead of throwing, so requests fall through to the database', async () => {
    await expect(cache.get('users', 'list:20:first')).resolves.toBeUndefined();
  });

  it('writes are skipped instead of throwing', async () => {
    await expect(cache.set('users', 'k', { a: 1 }, 60)).resolves.toBeUndefined();
  });

  it('invalidation failures are absorbed; entries still expire on their TTL', async () => {
    await expect(cache.invalidate('users')).resolves.toBeUndefined();
  });
});
