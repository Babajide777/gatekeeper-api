import { Router } from 'express';
import { AppError } from '../../lib/errors.js';
import { sendData } from '../../lib/http.js';
import type { Lifecycle } from '../../lib/lifecycle.js';

/** A dependency probe: resolves if the dependency is usable, rejects if not. */
export type ReadinessCheck = () => Promise<void>;

export interface HealthRouterDeps {
  lifecycle: Lifecycle;
  /** Keyed by dependency name, e.g. { database, redis }. Added in later steps. */
  readinessChecks: Record<string, ReadinessCheck>;
  /** A check slower than this counts as failed. */
  checkTimeoutMs?: number;
}

type CheckStatus = 'up' | 'down';

function withTimeout(check: ReadinessCheck, ms: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`timed out after ${ms}ms`));
    }, ms);
    check().then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/**
 * Two deliberately different probes:
 *
 * - GET /health (liveness): is the process able to serve HTTP at all? It never
 *   touches dependencies, so a database outage doesn't get healthy containers
 *   restarted for nothing.
 * - GET /ready (readiness): can this instance do useful work right now? It
 *   checks every dependency, and fails while the process is shutting down.
 */
export function createHealthRouter(deps: HealthRouterDeps): Router {
  const { lifecycle, readinessChecks, checkTimeoutMs = 2_000 } = deps;
  const router = Router();

  router.get('/health', (_req, res) => {
    sendData(res, { status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
  });

  router.get('/ready', async (req, res) => {
    if (lifecycle.isShuttingDown) {
      throw new AppError(503, 'SHUTTING_DOWN', 'The server is shutting down');
    }

    const entries = Object.entries(readinessChecks);
    const results = await Promise.allSettled(
      entries.map(([, check]) => withTimeout(check, checkTimeoutMs)),
    );

    const checks: Record<string, CheckStatus> = {};
    results.forEach((result, i) => {
      const name = entries[i]?.[0] ?? `check_${i}`;
      checks[name] = result.status === 'fulfilled' ? 'up' : 'down';
      if (result.status === 'rejected') {
        req.log.warn({ check: name, err: result.reason as unknown }, 'Readiness check failed');
      }
    });

    if (!results.every((r) => r.status === 'fulfilled')) {
      throw new AppError(503, 'NOT_READY', 'One or more dependencies are unavailable', { checks });
    }
    sendData(res, { status: 'ready', checks });
  });

  return router;
}
