import { describe, expect, it } from 'vitest';
import { normalizeEmail } from '../../src/lib/email.js';

describe('normalizeEmail', () => {
  it('trims surrounding whitespace and lower-cases', () => {
    expect(normalizeEmail('  Ada.Lovelace@Example.COM ')).toBe('ada.lovelace@example.com');
  });

  it('is idempotent', () => {
    const once = normalizeEmail(' Grace@Navy.mil');
    expect(normalizeEmail(once)).toBe(once);
  });
});
