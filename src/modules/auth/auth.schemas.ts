import { z } from 'zod';
import { normalizeEmail } from '../../lib/email.js';

const email = z
  .string()
  .trim()
  .max(254)
  // Documents the input side; the pipe below is what actually validates it.
  .meta({ format: 'email', examples: ['ada@example.com'] })
  .pipe(z.email({ error: 'must be a valid email address' }))
  .transform(normalizeEmail);

/**
 * Length is the policy, per NIST SP 800-63B: at least 12 characters, no
 * composition rules. The 128-character cap bounds hashing work per request.
 */
const newPassword = z
  .string()
  .min(12, 'must be at least 12 characters')
  .max(128, 'must be at most 128 characters');

export const signupSchema = z
  .object({
    email,
    name: z
      .string()
      .trim()
      .min(1, 'is required')
      .max(100)
      .meta({ examples: ['Ada Lovelace'] }),
    password: newPassword.meta({ examples: ['analytical-engine-1843'] }),
  })
  .meta({ id: 'SignupRequest' });

export const loginSchema = z
  .object({
    email,
    // Login never reveals the password policy: any non-empty string is checked.
    password: z
      .string()
      .min(1, 'is required')
      .max(128)
      .meta({ examples: ['analytical-engine-1843'] }),
  })
  .meta({ id: 'LoginRequest' });

export const verifyEmailSchema = z
  .object({
    token: z.string().min(1, 'is required').max(200).meta({
      description: 'The `token` query parameter from the link in the verification email',
    }),
  })
  .meta({ id: 'VerifyEmailRequest' });

export const resendVerificationSchema = z
  .object({ email })
  .meta({ id: 'ResendVerificationRequest' });

export const forgotPasswordSchema = z.object({ email }).meta({ id: 'ForgotPasswordRequest' });

export const resetPasswordSchema = z
  .object({
    token: z.string().min(1, 'is required').max(200).meta({
      description: 'The `token` query parameter from the link in the reset email',
    }),
    password: newPassword.meta({ examples: ['a-brand-new-passphrase-2026'] }),
  })
  .meta({ id: 'ResetPasswordRequest' });

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
