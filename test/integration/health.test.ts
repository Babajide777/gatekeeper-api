import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { buildTestApp } from '../helpers/app.js';

describe('GET /health', () => {
  it('reports liveness without consulting dependencies', async () => {
    const failingCheck = vi.fn(() => Promise.reject(new Error('db down')));
    const { app } = buildTestApp({ readinessChecks: { database: failingCheck } });

    const res = await request(app).get('/health').expect(200);

    expect(res.body).toEqual({ data: { status: 'ok', uptimeSeconds: expect.any(Number) } });
    expect(failingCheck).not.toHaveBeenCalled();
  });
});

describe('GET /ready', () => {
  it('is ready when there are no dependencies to check', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/ready').expect(200);
    expect(res.body).toEqual({ data: { status: 'ready', checks: {} } });
  });

  it('is ready when every check passes', async () => {
    const { app } = buildTestApp({
      readinessChecks: { database: () => Promise.resolve(), redis: () => Promise.resolve() },
    });
    const res = await request(app).get('/ready').expect(200);
    expect(res.body.data.checks).toEqual({ database: 'up', redis: 'up' });
  });

  it('returns 503 and names the failing dependency', async () => {
    const { app } = buildTestApp({
      readinessChecks: {
        database: () => Promise.resolve(),
        redis: () => Promise.reject(new Error('ECONNREFUSED')),
      },
    });
    const res = await request(app).get('/ready').expect(503);
    expect(res.body.error).toMatchObject({
      code: 'NOT_READY',
      details: { checks: { database: 'up', redis: 'down' } },
    });
  });

  it('treats a hanging check as down instead of hanging the probe', async () => {
    const { app } = buildTestApp({
      readinessChecks: { database: () => new Promise<void>(() => undefined) },
    });
    const started = Date.now();
    const res = await request(app).get('/ready').expect(503);
    expect(res.body.error.details.checks).toEqual({ database: 'down' });
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('returns 503 once shutdown has begun', async () => {
    const { app, lifecycle } = buildTestApp({
      readinessChecks: { database: () => Promise.resolve() },
    });
    lifecycle.markShuttingDown();
    const res = await request(app).get('/ready').expect(503);
    expect(res.body.error.code).toBe('SHUTTING_DOWN');
  });
});
