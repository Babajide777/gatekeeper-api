import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildTestApp } from '../helpers/app.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('request IDs', () => {
  it('generates a UUID when the client sends none', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/health');
    expect(res.headers['x-request-id']).toMatch(UUID);
  });

  it('propagates a safe incoming ID', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/health').set('x-request-id', 'trace-abc.123');
    expect(res.headers['x-request-id']).toBe('trace-abc.123');
  });

  it('replaces an unsafe incoming ID instead of trusting it', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/health').set('x-request-id', 'evil value; injected=1');
    expect(res.headers['x-request-id']).toMatch(UUID);
  });

  it('uses the same ID in the header and the error body', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/missing').set('x-request-id', 'req-42');
    expect(res.body.error.requestId).toBe('req-42');
  });
});
