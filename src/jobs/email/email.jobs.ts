import { z } from 'zod';

export const EMAIL_QUEUE = 'email';

/**
 * Every email job and its payload. Payloads are validated again in the worker,
 * because the queue is a boundary: a job written by an older or newer version
 * of the API must not crash the worker with an unexpected shape.
 *
 * Payloads carry ids, not secrets. Verification and reset tokens are generated
 * by the worker at send time, so no usable secret ever sits in Redis.
 */
export const emailJobSchemas = {
  'verification-email': z.object({ userId: z.uuid() }),
  'welcome-email': z.object({ userId: z.uuid() }),
  'login-notification': z.object({
    userId: z.uuid(),
    at: z.iso.datetime(),
    ip: z.string().optional(),
    userAgent: z.string().optional(),
  }),
  'password-reset-email': z.object({ userId: z.uuid() }),
  'password-changed': z.object({
    userId: z.uuid(),
    at: z.iso.datetime(),
    ip: z.string().optional(),
  }),
} as const;

export type EmailJobName = keyof typeof emailJobSchemas;
export type EmailJobData<N extends EmailJobName> = z.infer<(typeof emailJobSchemas)[N]>;

export function isEmailJobName(name: string): name is EmailJobName {
  return Object.hasOwn(emailJobSchemas, name);
}
