import express, { type Express } from 'express';
import type { Config } from './config/env.js';
import type { Lifecycle } from './lib/lifecycle.js';
import type { Logger } from './lib/logger.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFoundHandler } from './middleware/not-found.js';
import { requestLogger } from './middleware/request-logger.js';
import { createHealthRouter, type ReadinessCheck } from './modules/health/health.router.js';

export interface AppDeps {
  config: Config;
  logger: Logger;
  lifecycle: Lifecycle;
  readinessChecks?: Record<string, ReadinessCheck>;
}

/**
 * Builds the Express application without binding to a port.
 *
 * Everything the app needs is passed in rather than imported as a singleton.
 * server.ts wires real dependencies; tests wire fakes and drive the app
 * in-process with Supertest.
 */
export function createApp(deps: AppDeps): Express {
  const { logger, lifecycle, readinessChecks = {} } = deps;
  const app = express();

  app.disable('x-powered-by');

  // Request ID + logging first, so everything after it (errors included) can log
  // against the request.
  app.use(requestLogger(logger));
  app.use(express.json({ limit: '100kb' }));

  // Infrastructure probes live at the root, outside the versioned API.
  app.use(createHealthRouter({ lifecycle, readinessChecks }));

  // Feature routers are mounted under /api/v1 from Step 4 onwards.

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
