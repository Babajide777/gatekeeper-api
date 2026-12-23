import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { Worker } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/env.js';
import { EMAIL_QUEUE } from '../../src/jobs/email/email.jobs.js';
import { createEmailProcessor } from '../../src/jobs/email/email.processor.js';
import { createEmailQueue, type EmailJobs } from '../../src/jobs/email/email.queue.js';
import { createSmtpMailer, type Mailer } from '../../src/lib/mailer.js';
import { createPrisma } from '../../src/lib/prisma.js';
import { createRedis, type Redis } from '../../src/lib/redis.js';
import { TEST_JWT_SECRET, testLogger } from '../helpers/app.js';
import { resetDatabase } from '../helpers/db.js';
import { TEST_DATABASE_URL } from '../helpers/env.js';
import { startSmtpCatcher, waitFor } from '../helpers/smtp.js';

/**
 * The real pipeline end to end: API-side queue → Redis → BullMQ worker →
 * processor → SMTP. Needs Redis (TEST_REDIS_URL) as well as PostgreSQL.
 */
const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15';

// Possibly undefined: if setup fails part-way, teardown must still close
// whatever did start.
let smtp: Awaited<ReturnType<typeof startSmtpCatcher>>;
let producerRedis: Redis | undefined;
let workerRedis: Redis | undefined;
let emailJobs: EmailJobs | undefined;
let worker: Worker | undefined;
let mailer: Mailer | undefined;
const config = () =>
  loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DATABASE_URL,
    JWT_ACCESS_SECRET: TEST_JWT_SECRET,
    REDIS_URL: TEST_REDIS_URL,
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.port),
  });
let prisma: ReturnType<typeof createPrisma> | undefined;

beforeAll(async () => {
  smtp = await startSmtpCatcher();
  const cfg = config();
  prisma = createPrisma(cfg, testLogger);
  producerRedis = createRedis(cfg, testLogger, 'producer');
  workerRedis = createRedis(cfg, testLogger, 'worker');
  // The producer connection fails fast instead of queueing commands, so wait
  // for it to be ready before the first command.
  if (producerRedis.status !== 'ready') await once(producerRedis, 'ready');
  await producerRedis.flushdb(); // database 15 is reserved for these tests

  emailJobs = createEmailQueue(producerRedis);
  mailer = createSmtpMailer(cfg);
  worker = new Worker(
    EMAIL_QUEUE,
    createEmailProcessor({ prisma, mailer, config: cfg, logger: testLogger }),
    { connection: workerRedis, concurrency: 2 },
  );
  await worker.waitUntilReady();
});

afterAll(async () => {
  await worker?.close();
  await emailJobs?.close();
  mailer?.close();
  await Promise.all([producerRedis?.quit(), workerRedis?.quit()]);
  await prisma?.$disconnect();
  await smtp.close();
});

beforeEach(async () => {
  await resetDatabase(prisma!);
  smtp.messages.length = 0;
});

async function createUser() {
  return prisma!.user.create({
    data: { email: `${randomUUID()}@example.com`, name: 'Ada Lovelace', passwordHash: 'x' },
  });
}

describe('email pipeline (real Redis, BullMQ and SMTP)', () => {
  it('delivers a verification email queued by the API', async () => {
    const user = await createUser();
    await emailJobs!.sendVerificationEmail({ userId: user.id });

    await waitFor(() => smtp.messages.length === 1);
    const [message] = smtp.messages;
    expect(message!.to).toEqual([user.email]);
    expect(message!.raw).toContain('Subject: Verify your email address');
    expect(message!.raw).toMatch(/verify-email\?token=/);
  });

  it('sends the welcome email once, however many times it is queued', async () => {
    const user = await createUser();
    await Promise.all([
      emailJobs!.sendWelcomeEmail({ userId: user.id }),
      emailJobs!.sendWelcomeEmail({ userId: user.id }),
      emailJobs!.sendWelcomeEmail({ userId: user.id }),
    ]);

    await waitFor(() => smtp.messages.length >= 1);
    await new Promise((r) => setTimeout(r, 500)); // give any duplicates time to arrive
    expect(smtp.messages).toHaveLength(1);
  });

  it('delivers a login notification', async () => {
    const user = await createUser();
    await emailJobs!.sendLoginNotification(
      { userId: user.id, at: new Date().toISOString(), ip: '203.0.113.7', userAgent: 'curl' },
      randomUUID(),
    );
    await waitFor(() => smtp.messages.length === 1);
    expect(smtp.messages[0]!.raw).toContain('203.0.113.7');
  });

  it('delivers a password reset email and the password-changed notice', async () => {
    const user = await createUser();
    await emailJobs!.sendPasswordResetEmail({ userId: user.id });
    await emailJobs!.sendPasswordChangedNotification({
      userId: user.id,
      at: new Date().toISOString(),
      ip: '198.51.100.4',
    });

    await waitFor(() => smtp.messages.length === 2);
    const subjects = smtp.messages.map((m) => /Subject: (.*)/.exec(m.raw)?.[1]).sort();
    expect(subjects).toEqual(['Reset your password', 'Your password was changed']);
  });
});
