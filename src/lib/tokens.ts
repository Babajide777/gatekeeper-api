import { createHash, randomBytes } from 'node:crypto';

/**
 * An opaque secret: 256 bits from the OS CSPRNG, base64url-encoded so it is
 * safe in cookies and URLs. Used for refresh tokens and emailed links.
 */
export function generateSecureToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * SHA-256 rather than argon2: the token is already 256 bits of randomness, so
 * there is nothing to brute-force and a slow hash would only add latency. A
 * fast, deterministic hash also lets us look tokens up by an indexed column.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
