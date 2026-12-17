import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Role } from '../../src/generated/prisma/client.js';
import { errorHandler } from '../../src/middleware/error-handler.js';
import { requestLogger } from '../../src/middleware/request-logger.js';
import { requireRole } from '../../src/middleware/require-role.js';
import { testLogger } from '../helpers/app.js';

function appAs(role: Role | undefined) {
  const app = express();
  app.use(requestLogger(testLogger));
  app.use((req, _res, next) => {
    if (role) req.auth = { userId: 'u1', sessionId: 's1', role };
    next();
  });
  app.get('/admin', requireRole('ADMIN'), (_req, res) => res.json({ data: 'secret' }));
  app.get('/either', requireRole('USER', 'ADMIN'), (_req, res) => res.json({ data: 'ok' }));
  app.use(errorHandler);
  return app;
}

describe('requireRole', () => {
  it('lets a caller with the role through', async () => {
    await request(appAs('ADMIN')).get('/admin').expect(200);
  });

  it('refuses a caller without the role with 403 FORBIDDEN', async () => {
    const res = await request(appAs('USER')).get('/admin').expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('accepts any of several roles', async () => {
    await request(appAs('USER')).get('/either').expect(200);
    await request(appAs('ADMIN')).get('/either').expect(200);
  });

  it('treats an unauthenticated request as 401, not 403', async () => {
    const res = await request(appAs(undefined)).get('/admin').expect(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });
});
