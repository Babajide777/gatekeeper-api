/**
 * Shared process state. Readiness reads it; shutdown writes it. Flipping to
 * "shutting down" makes /ready fail first, so a load balancer or orchestrator
 * stops routing new traffic here while in-flight requests finish.
 */
export interface Lifecycle {
  readonly isShuttingDown: boolean;
  markShuttingDown(): void;
}

export function createLifecycle(): Lifecycle {
  let shuttingDown = false;
  return {
    get isShuttingDown() {
      return shuttingDown;
    },
    markShuttingDown() {
      shuttingDown = true;
    },
  };
}
