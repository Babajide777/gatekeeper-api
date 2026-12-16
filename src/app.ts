import cookieParser from 'cookie-parser';
import express, { type Express } from 'express';
import type { Config } from './config/env.js';
import type { EmailJobs } from './jobs/email/email.queue.js';
import type { Lifecycle } from './lib/lifecycle.js';
import type { Logger } from './lib/logger.js';
import type { PrismaClient } from './lib/prisma.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFoundHandler } from './middleware/not-found.js';
import { requestLogger } from './middleware/request-logger.js';
import { createAuthRouter } from './modules/auth/auth.router.js';
import { createAuthService } from './modules/auth/auth.service.js';
import { createTokenService } from './modules/auth/tokens.js';
import { createDocsRouter } from './modules/docs/docs.router.js';
import { createHealthRouter, type ReadinessCheck } from './modules/health/health.router.js';

export interface AppDeps {
  config: Config;
  logger: Logger;
  lifecycle: Lifecycle;
  prisma: PrismaClient;
  emailJobs: EmailJobs;
  readinessChecks?: Record<string, ReadinessCheck>;
}

/**
 * Builds the Express application without binding to a port.
 *
 * Everything the app needs is passed in rather than imported as a singleton.
 * server.ts wires real dependencies; tests wire their own and drive the app
 * in-process with Supertest.
 */
export function createApp(deps: AppDeps): Express {
  const { config, logger, lifecycle, prisma, emailJobs, readinessChecks = {} } = deps;

  const tokens = createTokenService(config);
  const auth = createAuthService({ prisma, config, tokens, logger, emailJobs });

  const app = express();
  app.disable('x-powered-by');

  // Request ID + logging first, so everything after it (errors included) can log
  // against the request.
  app.use(requestLogger(logger));
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // Infrastructure probes live at the root, outside the versioned API.
  app.use(createHealthRouter({ lifecycle, readinessChecks }));

  app.use('/api/v1/auth', createAuthRouter({ config, auth, tokens }));

  if (config.docs.enabled) {
    app.use('/docs', createDocsRouter());
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
