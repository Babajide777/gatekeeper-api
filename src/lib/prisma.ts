import { PrismaPg } from '@prisma/adapter-pg';
import type { Config } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';
import type { Logger } from './logger.js';

export type { PrismaClient };

/**
 * Creates the Prisma client for this process.
 *
 * Prisma 7 talks to Postgres through a driver adapter: the node-postgres (`pg`)
 * connection pool does the networking, and Prisma's query compiler, which runs
 * in-process, turns queries into SQL. There is no separate query-engine binary.
 *
 * Each process (API, worker) creates exactly one client and closes it on
 * shutdown via `disconnectPrisma`.
 */
export function createPrisma(config: Config, logger: Logger): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: config.database.url,
    max: config.database.poolMax,
    // Fail fast instead of queueing forever when the database is unreachable.
    connectionTimeoutMillis: 5_000,
  });

  const prisma = new PrismaClient({
    adapter,
    // Only warnings are forwarded. Query errors are not: they are thrown to the
    // caller, which either handles them (e.g. a duplicate email becomes a 409)
    // or lets them reach the error handler, where they are logged once with the
    // request ID. Logging them here too would double-log every failure.
    log: [{ emit: 'event', level: 'warn' }],
  });

  const dbLogger = logger.child({ component: 'prisma' });
  prisma.$on('warn', (event) => {
    dbLogger.warn({ target: event.target }, event.message);
  });

  return prisma;
}

/** Readiness probe: resolves only if the database answers a trivial query. */
export function databaseReadinessCheck(prisma: PrismaClient): () => Promise<void> {
  return async () => {
    await prisma.$queryRaw`SELECT 1`;
  };
}
