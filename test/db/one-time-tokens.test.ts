import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createOneTimeTokens } from '../../src/modules/auth/one-time-tokens.js';
import { hashToken } from '../../src/lib/tokens.js';
import { createTestPrisma, resetDatabase } from '../helpers/db.js';

const prisma = createTestPrisma();
const HOUR = 3600;

let clock = new Date('2026-12-14T12:00:00Z');
const tokens = createOneTimeTokens({ prisma, now: () => clock });
let userId: string;

beforeEach(async () => {
  await resetDatabase(prisma);
  clock = new Date('2026-12-14T12:00:00Z');
  const user = await prisma.user.create({
    data: { email: 'ada@example.com', name: 'Ada', passwordHash: 'x' },
  });
  userId = user.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('one-time tokens', () => {
  it('stores only a hash and redeems exactly once', async () => {
    const token = await tokens.issue(userId, 'EMAIL_VERIFICATION', HOUR);

    const row = await prisma.oneTimeToken.findFirstOrThrow();
    expect(row.tokenHash).toBe(hashToken(token));
    expect(row.expiresAt.getTime() - clock.getTime()).toBe(HOUR * 1000);

    await expect(tokens.consume(token, 'EMAIL_VERIFICATION')).resolves.toBe(userId);
    await expect(tokens.consume(token, 'EMAIL_VERIFICATION')).resolves.toBeUndefined();
  });

  it('rejects an expired token', async () => {
    const token = await tokens.issue(userId, 'EMAIL_VERIFICATION', HOUR);
    clock = new Date(clock.getTime() + HOUR * 1000 + 1);
    await expect(tokens.consume(token, 'EMAIL_VERIFICATION')).resolves.toBeUndefined();
  });

  it('rejects an unknown token', async () => {
    await expect(tokens.consume('made-up', 'EMAIL_VERIFICATION')).resolves.toBeUndefined();
  });

  it('retires older tokens when a new one is issued', async () => {
    const first = await tokens.issue(userId, 'EMAIL_VERIFICATION', HOUR);
    const second = await tokens.issue(userId, 'EMAIL_VERIFICATION', HOUR);

    await expect(tokens.consume(first, 'EMAIL_VERIFICATION')).resolves.toBeUndefined();
    await expect(tokens.consume(second, 'EMAIL_VERIFICATION')).resolves.toBe(userId);
  });

  it('lets only one of two concurrent redemptions succeed', async () => {
    const token = await tokens.issue(userId, 'EMAIL_VERIFICATION', HOUR);
    const results = await Promise.all([
      tokens.consume(token, 'EMAIL_VERIFICATION'),
      tokens.consume(token, 'EMAIL_VERIFICATION'),
    ]);
    expect(results.filter(Boolean)).toEqual([userId]);
  });

  it('reports when the latest token was issued', async () => {
    await expect(tokens.lastIssuedAt(userId, 'EMAIL_VERIFICATION')).resolves.toBeUndefined();
    await tokens.issue(userId, 'EMAIL_VERIFICATION', HOUR);
    const at = await tokens.lastIssuedAt(userId, 'EMAIL_VERIFICATION');
    expect(at).toBeInstanceOf(Date);
  });

  it('keeps purposes apart: a verification token cannot reset a password', async () => {
    const token = await tokens.issue(userId, 'EMAIL_VERIFICATION', HOUR);
    await expect(tokens.consume(token, 'PASSWORD_RESET')).resolves.toBeUndefined();
    await expect(tokens.consume(token, 'EMAIL_VERIFICATION')).resolves.toBe(userId);
  });

  it('issuing one purpose leaves the other purpose untouched', async () => {
    const verification = await tokens.issue(userId, 'EMAIL_VERIFICATION', HOUR);
    await tokens.issue(userId, 'PASSWORD_RESET', HOUR);
    await expect(tokens.consume(verification, 'EMAIL_VERIFICATION')).resolves.toBe(userId);
  });

  it('retireAll invalidates every outstanding token of a purpose', async () => {
    const reset = await tokens.issue(userId, 'PASSWORD_RESET', HOUR);
    const verification = await tokens.issue(userId, 'EMAIL_VERIFICATION', HOUR);
    await tokens.retireAll(userId, 'PASSWORD_RESET');
    await expect(tokens.consume(reset, 'PASSWORD_RESET')).resolves.toBeUndefined();
    await expect(tokens.consume(verification, 'EMAIL_VERIFICATION')).resolves.toBe(userId);
  });
});
