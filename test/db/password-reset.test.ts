import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createEmailProcessor } from '../../src/jobs/email/email.processor.js';
import { REFRESH_COOKIE } from '../../src/modules/auth/auth.router.js';
import { verifyPassword } from '../../src/lib/password.js';
import { buildTestApp, testConfig, testLogger, testPrisma } from '../helpers/app.js';
import { getSetCookie } from '../helpers/cookies.js';
import { resetDatabase } from '../helpers/db.js';
import { createFakeMailer, extractToken } from '../helpers/fakes.js';

const prisma = testPrisma;
const { app, queue } = buildTestApp();
const ada = { email: 'ada@example.com', name: 'Ada Lovelace', password: 'analytical-engine-1843' };
const NEW_PASSWORD = 'difference-engine-1822';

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

async function createUser({ verified = true } = {}) {
  const res = await post('/signup', ada).expect(201);
  const userId: string = res.body.data.user.id;
  if (verified) {
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
  }
  queue.clear();
  return userId;
}

/** Requests a reset and runs the queued job through the real processor. */
async function requestResetToken(email = ada.email): Promise<string> {
  await post('/forgot-password', { email }).expect(202);
  const [job] = queue.named('password-reset-email');
  const mail = createFakeMailer();
  const processor = createEmailProcessor({
    prisma,
    mailer: mail.mailer,
    config: testConfig,
    logger: testLogger,
  });
  await processor({ name: 'password-reset-email', data: job!.data });
  queue.clear();
  return extractToken(mail.sent[0]!);
}

function login(password: string) {
  return post('/login', { email: ada.email, password });
}

describe('POST /forgot-password', () => {
  const generic = {
    data: { message: 'If that address has an account, a password reset link is on its way.' },
  };

  it('gives the same answer for unknown and known emails, queueing only for real ones', async () => {
    const unknown = await post('/forgot-password', { email: 'nobody@example.com' }).expect(202);
    expect(unknown.body).toEqual(generic);
    expect(queue.jobs).toHaveLength(0);

    const userId = await createUser();
    const known = await post('/forgot-password', { email: ' ADA@Example.com ' }).expect(202);
    expect(known.body).toEqual(generic);
    expect(queue.jobs).toEqual([{ name: 'password-reset-email', data: { userId } }]);
  });

  it('does not send another email within the cooldown', async () => {
    await createUser();
    await requestResetToken();
    await post('/forgot-password', { email: ada.email }).expect(202);
    expect(queue.jobs).toHaveLength(0);
  });

  it('sends again once the cooldown has passed', async () => {
    await createUser();
    await requestResetToken();
    await prisma.oneTimeToken.updateMany({ data: { createdAt: new Date(Date.now() - 61_000) } });
    await post('/forgot-password', { email: ada.email }).expect(202);
    expect(queue.named('password-reset-email')).toHaveLength(1);
  });

  it('rejects an invalid email', async () => {
    const res = await post('/forgot-password', { email: 'nope' }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST /reset-password', () => {
  it('changes the password: the old one stops working, the new one works', async () => {
    const userId = await createUser();
    const token = await requestResetToken();

    const res = await post('/reset-password', { token, password: NEW_PASSWORD }).expect(200);
    expect(res.body.data.message).toMatch(/password has been changed/i);

    await login(ada.password).expect(401);
    await login(NEW_PASSWORD).expect(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    await expect(verifyPassword(user.passwordHash, NEW_PASSWORD)).resolves.toBe(true);
  });

  it('signs the account out everywhere and clears the refresh cookie', async () => {
    await createUser();
    const laptop = getSetCookie(await login(ada.password), REFRESH_COOKIE)!.value;
    const phone = getSetCookie(await login(ada.password), REFRESH_COOKIE)!.value;

    const token = await requestResetToken();
    const res = await post('/reset-password', { token, password: NEW_PASSWORD }).expect(200);
    expect(getSetCookie(res, REFRESH_COOKIE)?.value).toBe('');

    for (const cookie of [laptop, phone]) {
      await request(app)
        .post('/api/v1/auth/refresh')
        .set('cookie', `${REFRESH_COOKIE}=${cookie}`)
        .expect(401);
    }
    const reasons = await prisma.session.findMany({ select: { revokedReason: true } });
    expect(reasons.every((s) => s.revokedReason === 'PASSWORD_RESET')).toBe(true);
  });

  it('queues a password-changed notice with the request IP', async () => {
    const userId = await createUser();
    const token = await requestResetToken();
    await post('/reset-password', { token, password: NEW_PASSWORD }).expect(200);

    expect(queue.named('password-changed')).toEqual([
      {
        name: 'password-changed',
        data: { userId, at: expect.any(String), ip: expect.any(String) },
      },
    ]);
  });

  it('verifies an unverified account, since the link proves the address', async () => {
    const userId = await createUser({ verified: false });
    const token = await requestResetToken();
    await post('/reset-password', { token, password: NEW_PASSWORD }).expect(200);

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.emailVerifiedAt).toBeInstanceOf(Date);
    await login(NEW_PASSWORD).expect(200);
  });

  it('works only once', async () => {
    await createUser();
    const token = await requestResetToken();
    await post('/reset-password', { token, password: NEW_PASSWORD }).expect(200);
    const res = await post('/reset-password', { token, password: 'yet-another-password-1' }).expect(
      400,
    );
    expect(res.body.error.code).toBe('INVALID_RESET_TOKEN');
    await login(NEW_PASSWORD).expect(200);
  });

  it('accepts only the newest link', async () => {
    await createUser();
    const first = await requestResetToken();
    await prisma.oneTimeToken.updateMany({ data: { createdAt: new Date(Date.now() - 61_000) } });
    const second = await requestResetToken();

    await post('/reset-password', { token: first, password: NEW_PASSWORD }).expect(400);
    await post('/reset-password', { token: second, password: NEW_PASSWORD }).expect(200);
  });

  it('rejects an expired link', async () => {
    await createUser();
    const token = await requestResetToken();
    await prisma.oneTimeToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await post('/reset-password', { token, password: NEW_PASSWORD }).expect(400);
    await login(ada.password).expect(200);
  });

  it('rejects a verification token used as a reset token', async () => {
    const userId = await createUser({ verified: false });
    const mail = createFakeMailer();
    const processor = createEmailProcessor({
      prisma,
      mailer: mail.mailer,
      config: testConfig,
      logger: testLogger,
    });
    await processor({ name: 'verification-email', data: { userId } });
    const verificationToken = extractToken(mail.sent[0]!);

    const res = await post('/reset-password', {
      token: verificationToken,
      password: NEW_PASSWORD,
    }).expect(400);
    expect(res.body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  it('enforces the password policy without using up the token', async () => {
    await createUser();
    const token = await requestResetToken();

    const res = await post('/reset-password', { token, password: 'short' }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    await post('/reset-password', { token, password: NEW_PASSWORD }).expect(200);
  });

  it('still changes the password if the queue is down', async () => {
    await createUser();
    const token = await requestResetToken();
    queue.setFailing(true);
    await post('/reset-password', { token, password: NEW_PASSWORD }).expect(200);
    await login(NEW_PASSWORD).expect(200);
  });
});
