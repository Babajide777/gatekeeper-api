import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { buildTestApp, TEST_JWT_SECRET, TEST_REDIS_URL, testConfig } from '../helpers/app.js';

const FRONTEND = 'http://localhost:3000';

describe('security headers', () => {
  it('sets helmet headers on API responses', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/health').expect(200);

    expect(res.headers['content-security-policy']).toBe(
      "default-src 'none';frame-ancestors 'none'",
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(res.headers['referrer-policy']).toBe('no-referrer');
  });

  it('sets them on error responses too', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/nope').expect(404);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('gives Swagger UI a page policy, and only Swagger UI', async () => {
    const { app } = buildTestApp();
    const docs = await request(app).get('/docs/').expect(200);
    const api = await request(app).get('/health');

    const policy = docs.headers['content-security-policy'];
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("'unsafe-inline'");
    expect(policy).not.toContain('upgrade-insecure-requests');
    expect(api.headers['content-security-policy']).not.toContain('script-src');
  });
});

describe('CORS', () => {
  it('lets the frontend read responses and send cookies', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/health').set('origin', FRONTEND);

    expect(res.headers['access-control-allow-origin']).toBe(FRONTEND);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-expose-headers']).toContain('X-Request-Id');
  });

  it('gives other origins no CORS headers, so browsers block them', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/health').set('origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers preflight requests for the frontend', async () => {
    const { app } = buildTestApp();
    const res = await request(app)
      .options('/api/v1/auth/login')
      .set('origin', FRONTEND)
      .set('access-control-request-method', 'POST')
      .set('access-control-request-headers', 'content-type,authorization')
      .expect(204);

    expect(res.headers['access-control-allow-methods']).toContain('POST');
    expect(res.headers['access-control-allow-headers']).toMatch(/authorization/i);
    expect(res.headers['access-control-max-age']).toBe('600');
  });

  it('allows several configured origins', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: testConfig.database.url,
      JWT_ACCESS_SECRET: TEST_JWT_SECRET,
      REDIS_URL: TEST_REDIS_URL,
      CORS_ORIGINS: 'https://app.example.com,https://admin.example.com',
    });
    const { app } = buildTestApp({ config });

    for (const origin of ['https://app.example.com', 'https://admin.example.com']) {
      const res = await request(app).get('/health').set('origin', origin);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }
    const old = await request(app).get('/health').set('origin', FRONTEND);
    expect(old.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('serves requests without an Origin header (curl, servers)', async () => {
    const { app } = buildTestApp();
    await request(app).get('/health').expect(200);
  });
});
