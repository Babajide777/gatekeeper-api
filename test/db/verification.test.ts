import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createEmailProcessor } from '../../src/jobs/email/email.processor.js';
import { buildTestApp, testConfig, testLogger, testPrisma } from '../helpers/app.js';
import { resetDatabase } from '../helpers/db.js';
import { createFakeMailer, extractToken } from '../helpers/fakes.js';

const prisma = testPrisma;
const { app, queue } = buildTestApp();
const ada = { email: 'ada@example.com', name: 'Ada Lovelace', password: 'analytical-engine-1843' };

beforeEach(async () => {
  await resetDatabase(prisma);
  queue.clear();
  queue.setFailing(false);
});

afterAll(async () => {
  await prisma.$disconnect();
});

const post = (path: string, body?: object) =>
  request(app).post(`/api/v1/auth${path}`).set('user-agent', 'vitest-agent').send(body);

async function signupAndGetToken(): Promise<{ userId: string; token: string }> {
  const res = await post('/signup', ada).expect(201);
  const userId: string = res.body.data.user.id;

  // Run the queued job through the real processor, as the worker would.
  const mail = createFakeMailer();
  const processor = createEmailProcessor({
    prisma,
    mailer: mail.mailer,
    config: testConfig,
    logger: testLogger,
  });
  const [job] = queue.named('verification-email');
  await processor({ name: 'verification-email', data: job!.data });
  return { userId, token: extractToken(mail.sent[0]!) };
}

describe('signup', () => {
  it('queues a verification email', async () => {
    const res = await post('/signup', ada).expect(201);
    expect(queue.jobs).toEqual([
      { name: 'verification-email', data: { userId: res.body.data.user.id } },
    ]);
  });

  it('still creates the account if the queue is down', async () => {
    queue.setFailing(true);
    await post('/signup', ada).expect(201);
    await expect(prisma.user.count()).resolves.toBe(1);
  });
});

describe('login before verification', () => {
  beforeEach(async () => {
    await post('/signup', ada).expect(201);
    queue.clear();
  });

  it('is refused with 403 EMAIL_NOT_VERIFIED and no session', async () => {
    const res = await post('/login', { email: ada.email, password: ada.password }).expect(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    await expect(prisma.session.count()).resolves.toBe(0);
    expect(queue.jobs).toHaveLength(0);
  });

  it('reveals nothing about verification status without the right password', async () => {
    const res = await post('/login', { email: ada.email, password: 'wrong-password-123' }).expect(
      401,
    );
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('POST /verify-email', () => {
  it('verifies the account, queues the welcome email, and allows login', async () => {
    const { userId, token } = await signupAndGetToken();
    queue.clear();

    const res = await post('/verify-email', { token }).expect(200);
    expect(res.body.data.user.emailVerifiedAt).toEqual(expect.any(String));
    expect(queue.jobs).toEqual([
      { name: 'welcome-email', data: { userId }, jobId: `welcome-${userId}` },
    ]);

    await post('/login', { email: ada.email, password: ada.password }).expect(200);
  });

  it('works only once', async () => {
    const { token } = await signupAndGetToken();
    await post('/verify-email', { token }).expect(200);
    const res = await post('/verify-email', { token }).expect(400);
    expect(res.body.error.code).toBe('INVALID_VERIFICATION_TOKEN');
  });

  it('rejects an expired link', async () => {
    const { token } = await signupAndGetToken();
    await prisma.oneTimeToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await post('/verify-email', { token }).expect(400);
  });

  it('rejects an unknown or missing token', async () => {
    await post('/verify-email', { token: 'made-up' }).expect(400);
    const res = await post('/verify-email', {}).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('login after verification', () => {
  it('queues a sign-in notification keyed to the new session', async () => {
    const { token, userId } = await signupAndGetToken();
    await post('/verify-email', { token }).expect(200);
    queue.clear();

    await post('/login', { email: ada.email, password: ada.password }).expect(200);

    const session = await prisma.session.findFirstOrThrow();
    const [job] = queue.named('login-notification');
    expect(job).toMatchObject({
      jobId: `login-${session.id}`,
      data: { userId, userAgent: 'vitest-agent', at: expect.any(String) },
    });
  });

  it('still logs in if the queue is down', async () => {
    const { token } = await signupAndGetToken();
    await post('/verify-email', { token }).expect(200);
    queue.setFailing(true);
    await post('/login', { email: ada.email, password: ada.password }).expect(200);
  });
});

describe('POST /resend-verification', () => {
  const generic = {
    data: {
      message:
        'If that address belongs to an unverified account, a new verification link is on its way.',
    },
  };

  it('gives the same answer for unknown, verified and unverified emails', async () => {
    const unknown = await post('/resend-verification', { email: 'nobody@example.com' }).expect(202);
    expect(unknown.body).toEqual(generic);
    expect(queue.jobs).toHaveLength(0);

    await signupAndGetToken();
    // The signup's own email was sent just now, so this falls inside the cooldown.
    queue.clear();
    const unverified = await post('/resend-verification', { email: ada.email }).expect(202);
    expect(unverified.body).toEqual(generic);
  });

  it('queues a new email for an unverified account once the cooldown has passed', async () => {
    await signupAndGetToken();
    await prisma.oneTimeToken.updateMany({ data: { createdAt: new Date(Date.now() - 61_000) } });
    queue.clear();

    await post('/resend-verification', { email: ' ADA@example.com' }).expect(202);
    expect(queue.named('verification-email')).toHaveLength(1);
  });

  it('does not resend within the cooldown', async () => {
    await signupAndGetToken();
    queue.clear();
    await post('/resend-verification', { email: ada.email }).expect(202);
    expect(queue.jobs).toHaveLength(0);
  });

  it('does nothing for an already verified account', async () => {
    const { token } = await signupAndGetToken();
    await post('/verify-email', { token }).expect(200);
    await prisma.oneTimeToken.updateMany({ data: { createdAt: new Date(Date.now() - 61_000) } });
    queue.clear();

    await post('/resend-verification', { email: ada.email }).expect(202);
    expect(queue.jobs).toHaveLength(0);
  });
});
