import { z } from 'zod';
import { normalizeEmail } from '../../lib/email.js';

const email = z
  .string()
  .trim()
  .max(254)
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

export const signupSchema = z.object({
  email,
  name: z.string().trim().min(1, 'is required').max(100),
  password: newPassword,
});

export const loginSchema = z.object({
  email,
  // Login never reveals the password policy: any non-empty string is checked.
  password: z.string().min(1, 'is required').max(128),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
