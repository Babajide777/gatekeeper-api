import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { buildTestApp, TEST_JWT_SECRET, TEST_REDIS_URL, testConfig } from '../helpers/app.js';

interface JsonSchema {
  $ref?: string;
  properties?: Record<string, unknown>;
}
interface OpenApiSpec {
  paths: Record<
    string,
    Record<
      string,
      { responses: Record<string, { content?: Record<string, { schema?: JsonSchema }> }> }
    >
  >;
  components: { schemas: Record<string, JsonSchema> };
}

const baseEnv = {
  DATABASE_URL: testConfig.database.url,
  JWT_ACCESS_SECRET: TEST_JWT_SECRET,
  REDIS_URL: TEST_REDIS_URL,
};

describe('API docs', () => {
  it('serves the OpenAPI document covering every route', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/docs/openapi.json').expect(200);

    expect(res.body.openapi).toBe('3.1.0');
    expect(Object.keys(res.body.paths).sort()).toEqual([
      '/api/v1/auth/forgot-password',
      '/api/v1/auth/login',
      '/api/v1/auth/logout',
      '/api/v1/auth/logout-all',
      '/api/v1/auth/me',
      '/api/v1/auth/refresh',
      '/api/v1/auth/resend-verification',
      '/api/v1/auth/reset-password',
      '/api/v1/auth/signup',
      '/api/v1/auth/verify-email',
      '/api/v1/users',
      '/health',
      '/ready',
    ]);
    expect(res.body.components.securitySchemes).toHaveProperty('bearerAuth');
  });

  it('documents request bodies from the same schemas that validate them', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/docs/openapi.json');
    const signup = res.body.components.schemas.SignupRequest;

    expect(signup.required).toEqual(['email', 'name', 'password']);
    expect(signup.properties.password).toMatchObject({ minLength: 12, maxLength: 128 });
    expect(signup.properties.email).toMatchObject({ format: 'email' });
  });

  it('documents every JSON response with the { data } / { error } envelope', async () => {
    const { app } = buildTestApp();
    const spec = (await request(app).get('/docs/openapi.json')).body as OpenApiSpec;

    const resolve = (schema: JsonSchema): JsonSchema =>
      schema.$ref ? (spec.components.schemas[schema.$ref.split('/').pop()!] ?? {}) : schema;

    for (const [path, operations] of Object.entries(spec.paths)) {
      for (const [method, operation] of Object.entries(operations)) {
        for (const [status, response] of Object.entries(operation.responses)) {
          const schema = response.content?.['application/json']?.schema;
          if (!schema) continue; // e.g. 204 No Content
          const key = status.startsWith('2') ? 'data' : 'error';
          expect(
            Object.keys(resolve(schema).properties ?? {}),
            `${method} ${path} ${status}`,
          ).toContain(key);
        }
      }
    }
  });

  it('serves Swagger UI', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/docs/').expect(200);
    expect(res.headers['content-type']).toMatch(/html/);
    expect(res.text).toContain('swagger-ui');
  });

  it('is off by default in production', async () => {
    const config = loadConfig({ ...baseEnv, NODE_ENV: 'production' });
    expect(config.docs.enabled).toBe(false);
    const { app } = buildTestApp({ config });
    await request(app).get('/docs/openapi.json').expect(404);
  });

  it('can be switched on or off explicitly', () => {
    expect(
      loadConfig({ ...baseEnv, NODE_ENV: 'production', API_DOCS_ENABLED: 'true' }).docs.enabled,
    ).toBe(true);
    expect(loadConfig({ ...baseEnv, API_DOCS_ENABLED: 'false' }).docs.enabled).toBe(false);
  });
});
