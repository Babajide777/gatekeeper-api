import { createApp } from './app.js';
import { ConfigError, loadConfig, type Config } from './config/env.js';
import { createLifecycle } from './lib/lifecycle.js';
import { createLogger } from './lib/logger.js';
import { createPrisma, databaseReadinessCheck } from './lib/prisma.js';
import { createShutdown } from './lib/shutdown.js';

function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      // The logger depends on config, so a config failure goes straight to stderr.
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }
}

const config = readConfig();
const logger = createLogger(config);
const lifecycle = createLifecycle();
const prisma = createPrisma(config, logger);
const checkDatabase = databaseReadinessCheck(prisma);

const app = createApp({
  config,
  logger,
  lifecycle,
  prisma,
  readinessChecks: { database: checkDatabase },
});

const server = app.listen(config.server.port, config.server.host, () => {
  logger.info({ host: config.server.host, port: config.server.port }, 'gatekeeper-api listening');

  // Start serving even if the database is down: /health stays green, /ready
  // reports the outage, and requests recover by themselves once the database
  // is back. Crashing here would just put the container into a restart loop.
  checkDatabase().then(
    () => {
      logger.info('Database reachable');
    },
    (err: unknown) => {
      logger.warn({ err }, 'Database unreachable at startup; /ready will report not_ready');
    },
  );
});

server.on('error', (err) => {
  logger.fatal({ err }, 'HTTP server failed to start');
  process.exit(1);
});

const shutdown = createShutdown({
  server,
  lifecycle,
  logger,
  timeoutMs: config.server.shutdownTimeoutMs,
  // Closed in reverse order. Redis and the queue are added in later steps.
  cleanupTasks: [() => prisma.$disconnect()],
});

function exitAfterShutdown(reason: string, failureCode = 0): void {
  shutdown(reason).then(
    (result) => process.exit(result === 'clean' ? failureCode : 1),
    (err: unknown) => {
      logger.fatal({ err }, 'Shutdown failed');
      process.exit(1);
    },
  );
}

// SIGTERM: sent by Docker, Kubernetes and most process managers to stop us.
// SIGINT: Ctrl+C in a terminal.
process.once('SIGTERM', () => {
  exitAfterShutdown('SIGTERM');
});
process.once('SIGINT', () => {
  exitAfterShutdown('SIGINT');
});

// A crash leaves the process in an unknown state: log it, drain what we can,
// and exit non-zero so the supervisor restarts us.
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  exitAfterShutdown('uncaughtException', 1);
});
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  exitAfterShutdown('unhandledRejection', 1);
});
