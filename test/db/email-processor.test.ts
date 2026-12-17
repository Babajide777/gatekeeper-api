import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createEmailProcessor } from '../../src/jobs/email/email.processor.js';
import { createOneTimeTokens } from '../../src/modules/auth/one-time-tokens.js';
import { testConfig, testLogger } from '../helpers/app.js';
import { createTestPrisma, resetDatabase } from '../helpers/db.js';
import { createFakeMailer, extractToken } from '../helpers/fakes.js';

const prisma = createTestPrisma();
let fake = createFakeMailer();
let process = createEmailProcessor({
  prisma,
  mailer: fake.mailer,
  config: testConfig,
  logger: testLogger,
});
let userId: string;

beforeEach(async () => {
  await resetDatabase(prisma);
  fake = createFakeMailer();
  process = createEmailProcessor({
    prisma,
    mailer: fake.mailer,
    config: testConfig,
    logger: testLogger,
  });
  const user = await prisma.user.create({
    data: { email: 'ada@example.com', name: 'Ada Lovelace', passwordHash: 'x' },
  });
  userId = user.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('verification-email job', () => {
  it('sends a link to the frontend whose token verifies the account', async () => {
    await process({ name: 'verification-email', data: { userId } });

    expect(fake.sent).toHaveLength(1);
    const [email] = fake.sent;
    expect(email).toMatchObject({ to: 'ada@example.com', subject: 'Verify your email address' });
    expect(email!.text).toContain('http://localhost:3000/verify-email?token=');

    const tokens = createOneTimeTokens({ prisma });
    await expect(tokens.consume(extractToken(email!), 'EMAIL_VERIFICATION')).resolves.toBe(userId);
  });

  it('skips users who are already verified', async () => {
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    await process({ name: 'verification-email', data: { userId } });
    expect(fake.sent).toHaveLength(0);
  });

  it('throws when sending fails, so BullMQ retries; the retry gets a fresh link', async () => {
    fake.failNext(1);
    await expect(process({ name: 'verification-email', data: { userId } })).rejects.toThrow(
      'SMTP connection refused',
    );
    await process({ name: 'verification-email', data: { userId } });

    expect(fake.sent).toHaveLength(1);
    const live = await prisma.oneTimeToken.count({ where: { usedAt: null } });
    expect(live).toBe(1);
  });
});

describe('welcome-email job', () => {
  it('tells the user the account is ready and links to login', async () => {
    await process({ name: 'welcome-email', data: { userId } });
    expect(fake.sent[0]).toMatchObject({ subject: 'Your account is ready' });
    expect(fake.sent[0]!.text).toContain('http://localhost:3000/login');
  });
});

describe('login-notification job', () => {
  it('includes when and from where the sign-in happened', async () => {
    await process({
      name: 'login-notification',
      data: { userId, at: '2026-12-14T19:47:08.000Z', ip: '203.0.113.7', userAgent: 'Firefox' },
    });
    const [email] = fake.sent;
    expect(email!.subject).toBe('New sign-in to your account');
    expect(email!.text).toContain('203.0.113.7');
    expect(email!.text).toContain('Firefox');
  });
});

describe('password-reset-email job', () => {
  it('sends a reset link whose token resets, and only resets', async () => {
    await process({ name: 'password-reset-email', data: { userId } });

    const [email] = fake.sent;
    expect(email).toMatchObject({ to: 'ada@example.com', subject: 'Reset your password' });
    expect(email!.text).toContain('http://localhost:3000/reset-password?token=');
    expect(email!.text).toContain('30 minutes');

    const tokens = createOneTimeTokens({ prisma });
    const token = extractToken(email!);
    await expect(tokens.consume(token, 'EMAIL_VERIFICATION')).resolves.toBeUndefined();
    await expect(tokens.consume(token, 'PASSWORD_RESET')).resolves.toBe(userId);
  });

  it('works for unverified accounts too', async () => {
    await process({ name: 'password-reset-email', data: { userId } });
    expect(fake.sent).toHaveLength(1);
  });
});

describe('password-changed job', () => {
  it('sends a security notice with a way back in', async () => {
    await process({
      name: 'password-changed',
      data: { userId, at: '2026-12-17T14:00:00.000Z', ip: '198.51.100.4' },
    });
    const [email] = fake.sent;
    expect(email!.subject).toBe('Your password was changed');
    expect(email!.text).toContain('198.51.100.4');
    expect(email!.text).toContain('http://localhost:3000/forgot-password');
  });
});

describe('jobs that can never succeed', () => {
  it.each([
    ['an unknown job name', { name: 'carrier-pigeon', data: { userId: 'x' } }],
    ['an invalid payload', { name: 'welcome-email', data: { userId: 'not-a-uuid' } }],
    [
      'a deleted user',
      { name: 'welcome-email', data: { userId: '01a2756a-3bbb-72b8-8bfe-e4b067a19408' } },
    ],
  ])('drops %s without throwing, so it is not retried', async (_label, job) => {
    await expect(process(job)).resolves.toBeUndefined();
    expect(fake.sent).toHaveLength(0);
  });
});
