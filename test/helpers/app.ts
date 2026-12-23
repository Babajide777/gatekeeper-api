import { createApp, type AppDeps } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { createLifecycle } from '../../src/lib/lifecycle.js';
import { createLogger } from '../../src/lib/logger.js';
import { createPrisma, type PrismaClient } from '../../src/lib/prisma.js';
import { TEST_DATABASE_URL } from './env.js';
import { createFakeCache } from './cache.js';
import { createFakeEmailJobs } from './fakes.js';

export const TEST_JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
/** Never connected to by the unit/db tests; they use an in-memory queue. */
export const TEST_REDIS_URL = 'redis://localhost:6379';

export const testConfig = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DATABASE_URL,
  JWT_ACCESS_SECRET: TEST_JWT_SECRET,
  REDIS_URL: TEST_REDIS_URL,
  // Most suites send many requests from one IP; rate limits get their own tests.
  RATE_LIMIT_ENABLED: 'false',
});
export const testLogger = createLogger(testConfig);

/**
 * Prisma connects lazily, so tests that never query (health, errors) can share
 * this client without a database running.
 */
export const testPrisma: PrismaClient = createPrisma(testConfig, testLogger);

/**
 * Builds the real app with test defaults; override any dependency per test.
 * Email jobs go to an in-memory recorder (`queue`) and caching to an
 * in-memory cache (`cache`), so these tests need no Redis.
 */
export function buildTestApp(overrides: Partial<AppDeps> = {}) {
  const lifecycle = overrides.lifecycle ?? createLifecycle();
  const queue = createFakeEmailJobs();
  const cache = createFakeCache();
  const app = createApp({
    config: testConfig,
    logger: testLogger,
    lifecycle,
    prisma: testPrisma,
    emailJobs: queue.emailJobs,
    cache: cache.cache,
    ...overrides,
  });
  return { app, lifecycle, queue, cache };
}
