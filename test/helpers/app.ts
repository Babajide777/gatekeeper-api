import { createApp, type AppDeps } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { createLifecycle } from '../../src/lib/lifecycle.js';
import { createLogger } from '../../src/lib/logger.js';
import { createPrisma, type PrismaClient } from '../../src/lib/prisma.js';
import { TEST_DATABASE_URL } from './env.js';

export const TEST_JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';

export const testConfig = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DATABASE_URL,
  JWT_ACCESS_SECRET: TEST_JWT_SECRET,
});
export const testLogger = createLogger(testConfig);

/**
 * Prisma connects lazily, so tests that never query (health, errors) can share
 * this client without a database running.
 */
export const testPrisma: PrismaClient = createPrisma(testConfig, testLogger);

/** Builds the real app with test defaults; override any dependency per test. */
export function buildTestApp(overrides: Partial<AppDeps> = {}) {
  const lifecycle = overrides.lifecycle ?? createLifecycle();
  const app = createApp({
    config: testConfig,
    logger: testLogger,
    lifecycle,
    prisma: testPrisma,
    ...overrides,
  });
  return { app, lifecycle };
}
