/**
 * Canonical form used for storage and lookups, so `Ada@Example.com ` and
 * `ada@example.com` are the same account. Done in one place so signup, login,
 * password reset and the seed can never disagree.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
