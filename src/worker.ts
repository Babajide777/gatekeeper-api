import { Worker } from 'bullmq';
import express from 'express';
import { loadConfigOrExit } from './config/load.js';
import { EMAIL_QUEUE } from './jobs/email/email.jobs.js';
import { createEmailProcessor } from './jobs/email/email.processor.js';
import { createLifecycle } from './lib/lifecycle.js';
import { createLogger } from './lib/logger.js';
import { createSmtpMailer } from './lib/mailer.js';
import { createPrisma, databaseReadinessCheck } from './lib/prisma.js';
import { registerProcessHandlers } from './lib/process.js';
import { createRedis, redisReadinessCheck } from './lib/redis.js';
import { createShutdown } from './lib/shutdown.js';
import { errorHandler } from './middleware/error-handler.js';
import { notFoundHandler } from './middleware/not-found.js';
import { requestLogger } from './middleware/request-logger.js';
import { createHealthRouter } from './modules/health/health.router.js';

/**
 * Background worker: consumes the email queue. Runs as its own process (and
 * container) from the same codebase and image as the API, started with a
 * different command, so email delivery never slows down or crashes HTTP traffic.
 */
const config = loadConfigOrExit();
const logger = createLogger(config).child({ process: 'worker' });
const lifecycle = createLifecycle();

const prisma = createPrisma(config, logger);
const redis = createRedis(config, logger, 'worker');
const mailer = createSmtpMailer(config);
const processEmailJob = createEmailProcessor({ prisma, mailer, config, logger });

const worker = new Worker(EMAIL_QUEUE, processEmailJob, {
  connection: redis,
  concurrency: config.worker.concurrency,
});

worker.on('failed', (job, err) => {
  const attempts = job?.opts.attempts ?? 1;
  const final = (job?.attemptsMade ?? 0) >= attempts;
  logger[final ? 'error' : 'warn'](
    { err, jobId: job?.id, job: job?.name, attempt: job?.attemptsMade, attempts },
    final ? 'Email job failed permanently' : 'Email job failed; will retry',
  );
});
worker.on('error', (err) => {
  logger.error({ err }, 'Worker error');
});

// The worker has no public API, but it gets the same /health and /ready
// endpoints as the API so Docker can health-check it the same way.
const app = express();
app.disable('x-powered-by');
app.use(requestLogger(logger));
app.use(
  createHealthRouter({
    lifecycle,
    readinessChecks: {
      database: databaseReadinessCheck(prisma),
      redis: redisReadinessCheck(redis),
    },
  }),
);
app.use(notFoundHandler);
app.use(errorHandler);

const server = app.listen(config.worker.port, config.server.host, () => {
  logger.info(
    { queue: EMAIL_QUEUE, concurrency: config.worker.concurrency, port: config.worker.port },
    'Worker started',
  );
});

const shutdown = createShutdown({
  server,
  lifecycle,
  logger,
  timeoutMs: config.server.shutdownTimeoutMs,
  // Newest-first: stop taking jobs and let active ones finish, then close
  // connections they depend on.
  cleanupTasks: [
    () => prisma.$disconnect(),
    async () => {
      await redis.quit();
    },
    () => {
      mailer.close();
      return Promise.resolve();
    },
    () => worker.close(),
  ],
});

registerProcessHandlers(shutdown, logger);
