import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError, conflict } from '../../src/lib/errors.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { requestLogger } from '../../src/middleware/request-logger.js';
import { buildTestApp, testLogger } from '../helpers/app.js';

/** A minimal app that exercises the real error middleware against throwing routes. */
function appThatThrows(error: unknown) {
  const app = express();
  app.use(requestLogger(testLogger));
  app.get('/boom', () => {
    throw error;
  });
  app.get('/async-boom', async () => {
    await Promise.resolve();
    throw error;
  });
  app.use(errorHandler);
  return app;
}

describe('error handling through the full app', () => {
  it('returns 404 in the standard error shape for unknown routes', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/nope').expect(404);

    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Route GET /nope not found',
        requestId: res.headers['x-request-id'],
      },
    });
  });

  it('rejects malformed JSON with 400 INVALID_JSON', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/anything')
      .set('content-type', 'application/json')
      .send('{"broken":')
      .expect(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('rejects bodies over the size limit with 413', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/anything')
      .set('content-type', 'application/json')
      .send(JSON.stringify({ blob: 'x'.repeat(200 * 1024) }))
      .expect(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('rejects an unsupported body encoding with 415', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/anything')
      .set('content-type', 'application/json')
      .set('content-encoding', 'compress')
      .send('{}')
      .expect(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('rejects an unsupported charset with 415', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .post('/anything')
      .set('content-type', 'application/json; charset=latin1')
      .send('{}')
      .expect(415);
    expect(res.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });

  it('does not expose the x-powered-by header', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('errorHandler', () => {
  it('maps an AppError to its status, code and details', async () => {
    const app = appThatThrows(new AppError(422, 'UNPROCESSABLE', 'Nope', { field: 'email' }));
    const res = await request(app).get('/boom').expect(422);
    expect(res.body.error).toMatchObject({
      code: 'UNPROCESSABLE',
      message: 'Nope',
      details: { field: 'email' },
    });
  });

  it('omits details when an AppError has none', async () => {
    const res = await request(appThatThrows(conflict('Email already registered')))
      .get('/boom')
      .expect(409);
    expect(res.body.error).not.toHaveProperty('details');
  });

  it('maps a ZodError to 400 VALIDATION_ERROR with the issues', async () => {
    const result = z.object({ email: z.email() }).safeParse({ email: 'nope' });
    const res = await request(appThatThrows(result.error)).get('/boom').expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].path).toEqual(['email']);
  });

  it('hides unexpected errors behind a generic 500 with no stack or message', async () => {
    const res = await request(appThatThrows(new Error('secret db password in here')))
      .get('/boom')
      .expect(500);

    expect(res.body).toEqual({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
        requestId: res.headers['x-request-id'],
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });

  it('catches errors thrown from async handlers (Express 5)', async () => {
    const res = await request(appThatThrows(new Error('async failure')))
      .get('/async-boom')
      .expect(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
  });

  it('hands an error after the response started to Express, which aborts it', async () => {
    const app = express();
    app.use(requestLogger(testLogger));
    app.get('/partial', (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('partial');
      throw new Error('failed mid-stream');
    });
    app.get('/after', (_req, res) => res.json({ ok: true }));
    app.use(errorHandler);

    // The broken response is cut off rather than having an error body appended...
    await expect(request(app).get('/partial')).rejects.toThrow();
    // ...and the app keeps serving other requests.
    await request(app).get('/after').expect(200);
  });

  it('handles non-Error throwables', async () => {
    const res = await request(appThatThrows('a bare string')).get('/boom').expect(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
  });
});
