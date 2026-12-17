import type { Cache } from '../../src/lib/cache.js';

/**
 * In-memory Cache with the same versioned-namespace semantics as the Redis
 * one (values round-trip through JSON, like Redis). TTLs are ignored.
 */
export function createFakeCache() {
  const store = new Map<string, string>();
  const versions = new Map<string, number>();
  let failing = false;
  const stats = { gets: 0, hits: 0, sets: 0, invalidations: 0 };

  const keyFor = (namespace: string, key: string) =>
    `${namespace}:v${versions.get(namespace) ?? 0}:${key}`;

  const cache: Cache = {
    get<T>(namespace: string, key: string) {
      stats.gets += 1;
      if (failing) return Promise.resolve(undefined);
      const raw = store.get(keyFor(namespace, key));
      if (raw !== undefined) stats.hits += 1;
      return Promise.resolve(raw === undefined ? undefined : (JSON.parse(raw) as T));
    },
    set(namespace, key, value) {
      stats.sets += 1;
      if (!failing) store.set(keyFor(namespace, key), JSON.stringify(value));
      return Promise.resolve();
    },
    invalidate(namespace) {
      stats.invalidations += 1;
      versions.set(namespace, (versions.get(namespace) ?? 0) + 1);
      return Promise.resolve();
    },
  };

  return {
    cache,
    stats,
    clear() {
      store.clear();
      versions.clear();
      Object.assign(stats, { gets: 0, hits: 0, sets: 0, invalidations: 0 });
    },
    /** Behave like an unreachable Redis: every read misses, writes are dropped. */
    setFailing(value: boolean) {
      failing = value;
    },
  };
}
