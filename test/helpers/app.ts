import { createApp, type AppDeps } from '../../src/app.js';
import { loadConfig } from '../../src/config/env.js';
import { createLifecycle } from '../../src/lib/lifecycle.js';
import { createLogger } from '../../src/lib/logger.js';
import { TEST_DATABASE_URL } from './env.js';

export const testConfig = loadConfig({ NODE_ENV: 'test', DATABASE_URL: TEST_DATABASE_URL });
export const testLogger = createLogger(testConfig);

/** Builds the real app with test defaults; override any dependency per test. */
export function buildTestApp(overrides: Partial<AppDeps> = {}) {
  const lifecycle = overrides.lifecycle ?? createLifecycle();
  const app = createApp({ config: testConfig, logger: testLogger, lifecycle, ...overrides });
  return { app, lifecycle };
}
