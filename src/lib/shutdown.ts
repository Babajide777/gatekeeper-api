import type { Server } from 'node:http';
import type { Lifecycle } from './lifecycle.js';
import type { Logger } from './logger.js';

/** Releases a resource (DB pool, Redis client, queue worker) during shutdown. */
export type CleanupTask = () => Promise<void>;

export interface ShutdownOptions {
  server: Server;
  lifecycle: Lifecycle;
  logger: Logger;
  timeoutMs: number;
  /** Run in reverse registration order after the HTTP server has closed. */
  cleanupTasks?: CleanupTask[];
}

export type ShutdownResult = 'clean' | 'timeout';

/**
 * Builds an idempotent shutdown routine:
 *
 * 1. Mark the process as shutting down, so /ready starts returning 503.
 * 2. Stop accepting connections and close idle keep-alive sockets, while
 *    letting in-flight requests finish.
 * 3. Release resources such as DB and Redis connections, newest first.
 *
 * If that does not finish within `timeoutMs`, remaining sockets are destroyed
 * and the result is 'timeout'. The function never calls process.exit; the entry
 * point decides the exit code, which keeps this testable.
 */
export function createShutdown(
  options: ShutdownOptions,
): (reason: string) => Promise<ShutdownResult> {
  const { server, lifecycle, logger, timeoutMs, cleanupTasks = [] } = options;
  let inFlight: Promise<ShutdownResult> | undefined;

  const drain = async (): Promise<void> => {
    await new Promise<void>((resolve, reject) => {
      // server.close() only closes connections that are idle at the moment it is
      // called. A keep-alive socket whose request finishes afterwards would stay
      // open until its keep-alive timeout, so keep sweeping idle sockets until done.
      const sweep = setInterval(() => {
        server.closeIdleConnections();
      }, 50);
      sweep.unref();

      server.close((err) => {
        clearInterval(sweep);
        if (err) reject(err);
        else resolve();
      });
      server.closeIdleConnections();
    });

    for (const task of [...cleanupTasks].reverse()) {
      await task();
    }
  };

  return (reason) => {
    if (inFlight) return inFlight;

    logger.info({ reason }, 'Shutdown started');
    lifecycle.markShuttingDown();

    inFlight = new Promise<ShutdownResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        logger.error({ timeoutMs }, 'Shutdown timed out; forcing open connections closed');
        server.closeAllConnections();
        resolve('timeout');
      }, timeoutMs);
      timer.unref();

      drain().then(
        () => {
          clearTimeout(timer);
          logger.info('Shutdown complete');
          resolve('clean');
        },
        (err: unknown) => {
          clearTimeout(timer);
          reject(err instanceof Error ? err : new Error(String(err)));
        },
      );
    });

    return inFlight;
  };
}
