import type { Logger } from './logger.js';
import type { Redis } from './redis.js';

/**
 * A small JSON cache with namespace-wide invalidation. The interface is all
 * the app depends on; tests use an in-memory implementation.
 */
export interface Cache {
  /** Returns the cached value, or undefined on a miss or any cache failure. */
  get<T>(namespace: string, key: string): Promise<T | undefined>;
  /** Stores a value for `ttlSeconds`. Failures are logged, never thrown. */
  set(namespace: string, key: string, value: unknown, ttlSeconds: number): Promise<void>;
  /** Makes every entry in the namespace unreachable at once. */
  invalidate(namespace: string): Promise<void>;
}

/**
 * Redis-backed cache-aside store.
 *
 * Invalidation uses a version number per namespace rather than deleting keys:
 * every key embeds the current version (`cache:users:v7:...`), and
 * invalidating just increments it. Old entries become unreachable instantly
 * and expire on their own TTL. That's one O(1) command, with no SCAN over the
 * keyspace and no race with a request writing a stale entry mid-delete.
 *
 * The cache fails open: if Redis is down, reads miss and writes are skipped,
 * so requests fall through to the database instead of failing.
 */
export function createRedisCache(redis: Redis, logger: Logger): Cache {
  const log = logger.child({ component: 'cache' });
  const versionKey = (namespace: string) => `cache:${namespace}:version`;

  async function versionedKey(namespace: string, key: string): Promise<string> {
    const version = (await redis.get(versionKey(namespace))) ?? '0';
    return `cache:${namespace}:v${version}:${key}`;
  }

  return {
    async get<T>(namespace: string, key: string) {
      try {
        const raw = await redis.get(await versionedKey(namespace, key));
        return raw === null ? undefined : (JSON.parse(raw) as T);
      } catch (err) {
        log.warn({ err, namespace }, 'Cache read failed; falling back to the database');
        return undefined;
      }
    },

    async set(namespace, key, value, ttlSeconds) {
      try {
        await redis.set(
          await versionedKey(namespace, key),
          JSON.stringify(value),
          'EX',
          ttlSeconds,
        );
      } catch (err) {
        log.warn({ err, namespace }, 'Cache write failed; continuing without caching');
      }
    },

    async invalidate(namespace) {
      try {
        await redis.incr(versionKey(namespace));
      } catch (err) {
        // Entries will still expire on their TTL, so staleness is bounded.
        log.warn({ err, namespace }, 'Cache invalidation failed; entries will expire on their TTL');
      }
    },
  };
}
