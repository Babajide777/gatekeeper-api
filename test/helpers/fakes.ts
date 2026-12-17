import type { EmailJobData, EmailJobName } from '../../src/jobs/email/email.jobs.js';
import type { EmailJobs } from '../../src/jobs/email/email.queue.js';
import type { Mailer, MailMessage } from '../../src/lib/mailer.js';

export interface RecordedJob<N extends EmailJobName = EmailJobName> {
  name: N;
  data: EmailJobData<N>;
  jobId?: string;
}

/** An in-memory EmailJobs that records what the API asked to send. */
export function createFakeEmailJobs() {
  const jobs: RecordedJob[] = [];
  let failing = false;

  const record = (job: RecordedJob) => {
    if (failing) return Promise.reject(new Error('queue unavailable'));
    jobs.push(job);
    return Promise.resolve();
  };

  const emailJobs: EmailJobs = {
    sendVerificationEmail: (data) => record({ name: 'verification-email', data }),
    sendWelcomeEmail: (data) =>
      record({ name: 'welcome-email', data, jobId: `welcome-${data.userId}` }),
    sendLoginNotification: (data, sessionId) =>
      record({ name: 'login-notification', data, jobId: `login-${sessionId}` }),
    sendPasswordResetEmail: (data) => record({ name: 'password-reset-email', data }),
    sendPasswordChangedNotification: (data) => record({ name: 'password-changed', data }),
    close: () => Promise.resolve(),
  };

  return {
    emailJobs,
    jobs,
    named<N extends EmailJobName>(name: N): RecordedJob<N>[] {
      return jobs.filter((j): j is RecordedJob<N> => j.name === name);
    },
    clear() {
      jobs.length = 0;
    },
    /** Make every enqueue fail, as if Redis were down. */
    setFailing(value: boolean) {
      failing = value;
    },
  };
}

/** A Mailer that keeps sent messages in memory. */
export function createFakeMailer() {
  const sent: MailMessage[] = [];
  let failNext = 0;
  const mailer: Mailer = {
    send(message) {
      if (failNext > 0) {
        failNext -= 1;
        return Promise.reject(new Error('SMTP connection refused'));
      }
      sent.push(message);
      return Promise.resolve();
    },
    close() {
      // Nothing to release.
    },
  };
  return {
    mailer,
    sent,
    /** Make the next `count` sends fail, to exercise retries. */
    failNext(count: number) {
      failNext = count;
    },
  };
}

/** Pulls the token out of a verification or reset link in an email body. */
export function extractToken(message: MailMessage): string {
  const match = /[?&]token=([A-Za-z0-9_-]+)/.exec(message.text);
  if (!match?.[1]) throw new Error('No token link in email');
  return decodeURIComponent(match[1]);
}
