import type { Config } from '../../config/env.js';
import type { Logger } from '../../lib/logger.js';
import type { Mailer } from '../../lib/mailer.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { createOneTimeTokens } from '../../modules/auth/one-time-tokens.js';
import {
  emailJobSchemas,
  isEmailJobName,
  type EmailJobData,
  type EmailJobName,
} from './email.jobs.js';
import {
  loginNotificationEmail,
  passwordChangedEmail,
  passwordResetEmail,
  verificationEmail,
  welcomeEmail,
} from './templates/index.js';

/** The subset of a BullMQ job the processor reads; keeps it testable without Redis. */
export interface JobLike {
  id?: string | undefined;
  name: string;
  data: unknown;
}

export interface EmailProcessorDeps {
  prisma: PrismaClient;
  mailer: Mailer;
  config: Config;
  logger: Logger;
  now?: () => Date;
}

/**
 * Turns an email job into a sent email. Throwing makes BullMQ retry the job
 * with backoff; returning means done. Jobs that can never succeed (unknown
 * name, bad payload, deleted user) are logged and dropped rather than retried.
 */
export function createEmailProcessor(deps: EmailProcessorDeps) {
  const { prisma, mailer, config, logger, now = () => new Date() } = deps;
  const oneTimeTokens = createOneTimeTokens({ prisma, now });
  const ttlHours = config.emailVerificationTtlSeconds / 3600;
  const resetTtlMinutes = config.passwordResetTtlSeconds / 60;

  async function findUser(userId: string, log: Logger) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, emailVerifiedAt: true },
    });
    if (!user) log.warn('User no longer exists; skipping');
    return user;
  }

  /** Validates a payload; bad payloads are logged and dropped, never retried. */
  function parse<N extends EmailJobName>(name: N, data: unknown, log: Logger) {
    const result = emailJobSchemas[name].safeParse(data);
    if (!result.success) {
      log.error({ issues: result.error.issues }, 'Invalid job payload; dropping');
      return undefined;
    }
    return result.data as EmailJobData<N>;
  }

  async function sendVerification(data: EmailJobData<'verification-email'>, log: Logger) {
    const user = await findUser(data.userId, log);
    if (!user) return;
    if (user.emailVerifiedAt) {
      log.info('Already verified; skipping');
      return;
    }

    // Generated here, at send time, so the secret never sits in Redis. A retry
    // issues a fresh token, which retires the previous one.
    const token = await oneTimeTokens.issue(
      user.id,
      'EMAIL_VERIFICATION',
      config.emailVerificationTtlSeconds,
    );
    const link = `${config.frontendUrl}/verify-email?token=${encodeURIComponent(token)}`;
    await mailer.send(
      verificationEmail({ to: user.email, name: user.name, link, expiresInHours: ttlHours }),
    );
    log.info('Verification email sent');
  }

  async function sendWelcome(data: EmailJobData<'welcome-email'>, log: Logger) {
    const user = await findUser(data.userId, log);
    if (!user) return;
    await mailer.send(
      welcomeEmail({ to: user.email, name: user.name, loginLink: `${config.frontendUrl}/login` }),
    );
    log.info('Welcome email sent');
  }

  async function sendLoginNotification(data: EmailJobData<'login-notification'>, log: Logger) {
    const user = await findUser(data.userId, log);
    if (!user) return;
    await mailer.send(
      loginNotificationEmail({
        to: user.email,
        name: user.name,
        at: new Date(data.at),
        ip: data.ip,
        userAgent: data.userAgent,
      }),
    );
    log.info('Login notification sent');
  }

  async function sendPasswordReset(data: EmailJobData<'password-reset-email'>, log: Logger) {
    const user = await findUser(data.userId, log);
    if (!user) return;

    const token = await oneTimeTokens.issue(
      user.id,
      'PASSWORD_RESET',
      config.passwordResetTtlSeconds,
    );
    const link = `${config.frontendUrl}/reset-password?token=${encodeURIComponent(token)}`;
    await mailer.send(
      passwordResetEmail({
        to: user.email,
        name: user.name,
        link,
        expiresInMinutes: resetTtlMinutes,
      }),
    );
    log.info('Password reset email sent');
  }

  async function sendPasswordChanged(data: EmailJobData<'password-changed'>, log: Logger) {
    const user = await findUser(data.userId, log);
    if (!user) return;
    await mailer.send(
      passwordChangedEmail({
        to: user.email,
        name: user.name,
        at: new Date(data.at),
        ip: data.ip,
        forgotPasswordLink: `${config.frontendUrl}/forgot-password`,
      }),
    );
    log.info('Password changed notification sent');
  }

  return async function processEmailJob(job: JobLike): Promise<void> {
    const log = logger.child({ jobId: job.id, job: job.name });

    if (!isEmailJobName(job.name)) {
      log.error('Unknown email job; dropping');
      return;
    }

    switch (job.name) {
      case 'verification-email': {
        const data = parse('verification-email', job.data, log);
        if (data) await sendVerification(data, log);
        return;
      }
      case 'welcome-email': {
        const data = parse('welcome-email', job.data, log);
        if (data) await sendWelcome(data, log);
        return;
      }
      case 'login-notification': {
        const data = parse('login-notification', job.data, log);
        if (data) await sendLoginNotification(data, log);
        return;
      }
      case 'password-reset-email': {
        const data = parse('password-reset-email', job.data, log);
        if (data) await sendPasswordReset(data, log);
        return;
      }
      case 'password-changed': {
        const data = parse('password-changed', job.data, log);
        if (data) await sendPasswordChanged(data, log);
        return;
      }
    }
  };
}
