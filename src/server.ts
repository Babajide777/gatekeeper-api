import { createApp } from './app.js';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { createRedisCache } from './lib/cache.js';
import { loadConfigOrExit } from './config/load.js';
import { createEmailQueue } from './jobs/email/email.queue.js';
import { createLifecycle } from './lib/lifecycle.js';
import { createLogger } from './lib/logger.js';
import { createPrisma, databaseReadinessCheck } from './lib/prisma.js';
import { registerProcessHandlers } from './lib/process.js';
import { createRedis, redisReadinessCheck } from './lib/redis.js';
import { createShutdown } from './lib/shutdown.js';

const config = loadConfigOrExit();
const logger = createLogger(config);
const lifecycle = createLifecycle();

const prisma = createPrisma(config, logger);
const redis = createRedis(config, logger, 'producer');
const emailJobs = createEmailQueue(redis);
const cache = createRedisCache(redis, logger);

const checkDatabase = databaseReadinessCheck(prisma);
const app = createApp({
  config,
  logger,
  lifecycle,
  prisma,
  emailJobs,
  cache,
  // Counters in Redis are shared by every API instance, so a client can't
  // multiply its allowance by hitting different containers.
  rateLimitStore: (name) =>
    new RedisStore({
      prefix: `rl:${name}:`,
      sendCommand: (command: string, ...args: string[]) =>
        redis.call(command, ...args) as Promise<RedisReply>,
    }),
  readinessChecks: { database: checkDatabase, redis: redisReadinessCheck(redis) },
});

const server = app.listen(config.server.port, config.server.host, () => {
  logger.info({ host: config.server.host, port: config.server.port }, 'gatekeeper-api listening');

  // Start serving even if a dependency is down: /health stays green, /ready
  // reports the outage, and requests recover by themselves once it is back.
  // Crashing here would just put the container into a restart loop.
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
  // Closed newest-first after the HTTP server: queue, then Redis, then Prisma.
  cleanupTasks: [
    () => prisma.$disconnect(),
    async () => {
      await redis.quit();
    },
    () => emailJobs.close(),
  ],
});

registerProcessHandlers(shutdown, logger);
