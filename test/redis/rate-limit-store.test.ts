import { once } from 'node:events';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { RATE_LIMITS } from '../../src/middleware/rate-limit.js';
import { createRedis, type Redis } from '../../src/lib/redis.js';
import { buildTestApp, TEST_JWT_SECRET, testLogger } from '../helpers/app.js';
import { TEST_DATABASE_URL } from '../helpers/env.js';

/** Rate-limit counters in real Redis (database 13), shared by app instances. */
const REDIS_URL = (process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15').replace(
  /\/\d+$/,
  '/13',
);

let redis: Redis | undefined;

const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DATABASE_URL,
  JWT_ACCESS_SECRET: TEST_JWT_SECRET,
  REDIS_URL,
  TRUST_PROXY: '1',
});

beforeAll(async () => {
  redis = createRedis(config, testLogger, 'producer');
  if (redis.status !== 'ready') await once(redis, 'ready');
  await redis.flushdb();
});

afterAll(async () => {
  await redis?.quit();
});

function instance() {
  return buildTestApp({
    config,
    rateLimitStore: (name) =>
      new RedisStore({
        prefix: `rl:${name}:`,
        sendCommand: (command: string, ...args: string[]) =>
          redis!.call(command, ...args) as Promise<RedisReply>,
      }),
  }).app;
}

describe('Redis rate-limit store', () => {
  it('shares one allowance across API instances', async () => {
    const [a, b] = [instance(), instance()];
    const send = (app: typeof a) =>
      request(app)
        .post('/api/v1/auth/forgot-password')
        .set('x-forwarded-for', '203.0.113.77')
        .send({ email: 'x@example.com' });

    // Alternate between two "containers"; together they spend one budget.
    for (let i = 0; i < RATE_LIMITS.email.limit; i += 1) {
      await send(i % 2 === 0 ? a : b).expect(202);
    }
    await send(a).expect(429);
    await send(b).expect(429);

    const keys = await redis!.keys('rl:email:*');
    expect(keys.length).toBeGreaterThan(0);
  });
});
