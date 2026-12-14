import { Redis } from 'ioredis';
import type { Config } from '../config/env.js';
import type { Logger } from './logger.js';

export type { Redis };

export type RedisRole = 'producer' | 'worker';

/**
 * Creates a Redis connection for BullMQ.
 *
 * The two roles need opposite failure behaviour:
 *
 * - producer (the API): commands fail fast when Redis is down
 *   (enableOfflineQueue off, bounded retries), so an HTTP request is never
 *   left hanging on a queue it can't reach.
 * - worker: BullMQ blocks on Redis while waiting for jobs, which requires
 *   maxRetriesPerRequest = null so a blocking call is never cut off.
 *
 * Both reconnect automatically when Redis comes back.
 */
export function createRedis(config: Config, logger: Logger, role: RedisRole): Redis {
  const redis = new Redis(config.redis.url, {
    connectionName: `gatekeeper-${role}`,
    ...(role === 'producer'
      ? { enableOfflineQueue: false, maxRetriesPerRequest: 1 }
      : { maxRetriesPerRequest: null }),
    retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
  });

  const log = logger.child({ component: 'redis', role });
  let wasReady = false;
  redis.on('ready', () => {
    wasReady = true;
    log.info('Redis connected');
  });
  redis.on('error', (err) => {
    // ioredis emits an error on every failed reconnect attempt. Log once per
    // outage at warn, then stay quiet until it recovers.
    if (wasReady) {
      wasReady = false;
      log.warn({ err }, 'Redis connection lost; reconnecting');
    }
  });

  return redis;
}

/** Readiness probe: resolves only if Redis answers PING. */
export function redisReadinessCheck(redis: Redis): () => Promise<void> {
  return async () => {
    await redis.ping();
  };
}
