import { Queue } from 'bullmq';
import type { Redis } from '../../lib/redis.js';
import { EMAIL_QUEUE, type EmailJobData, type EmailJobName } from './email.jobs.js';

/** What the API needs from the queue. Tests swap in a fake that records jobs. */
export interface EmailJobs {
  sendVerificationEmail(data: EmailJobData<'verification-email'>): Promise<void>;
  sendWelcomeEmail(data: EmailJobData<'welcome-email'>): Promise<void>;
  sendLoginNotification(data: EmailJobData<'login-notification'>, sessionId: string): Promise<void>;
  sendPasswordResetEmail(data: EmailJobData<'password-reset-email'>): Promise<void>;
  sendPasswordChangedNotification(data: EmailJobData<'password-changed'>): Promise<void>;
  close(): Promise<void>;
}

const DAY_SECONDS = 24 * 60 * 60;

export function createEmailQueue(connection: Redis): EmailJobs {
  const queue = new Queue(EMAIL_QUEUE, {
    connection,
    defaultJobOptions: {
      // Transient SMTP failures are normal: retry 5 times over ~2.5 minutes.
      attempts: 5,
      backoff: { type: 'exponential', delay: 5_000 },
      // Keep recent history for debugging without letting Redis grow forever.
      removeOnComplete: { age: DAY_SECONDS, count: 1_000 },
      removeOnFail: { age: 7 * DAY_SECONDS },
    },
  });

  async function add<N extends EmailJobName>(name: N, data: EmailJobData<N>, jobId?: string) {
    await queue.add(name, data, jobId ? { jobId } : {});
  }

  return {
    sendVerificationEmail: (data) => add('verification-email', data),
    // Fixed job ids make these idempotent: enqueueing the same event twice
    // (a retried request, a double click) still sends one email.
    sendWelcomeEmail: (data) => add('welcome-email', data, `welcome-${data.userId}`),
    sendLoginNotification: (data, sessionId) =>
      add('login-notification', data, `login-${sessionId}`),
    sendPasswordResetEmail: (data) => add('password-reset-email', data),
    sendPasswordChangedNotification: (data) => add('password-changed', data),
    close: () => queue.close(),
  };
}
