import type { Logger } from './logger.js';
import type { ShutdownResult } from './shutdown.js';

/**
 * Wires OS signals and crash handlers to a shutdown routine. Shared by the API
 * and the worker so both stop the same way.
 */
export function registerProcessHandlers(
  shutdown: (reason: string) => Promise<ShutdownResult>,
  logger: Logger,
): void {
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
}
