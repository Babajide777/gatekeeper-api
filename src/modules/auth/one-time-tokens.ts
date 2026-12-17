import type { OneTimeTokenPurpose, Prisma } from '../../generated/prisma/client.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { generateSecureToken, hashToken } from '../../lib/tokens.js';

type Db = PrismaClient | Prisma.TransactionClient;

export interface OneTimeTokenDeps {
  prisma: PrismaClient;
  now?: () => Date;
}

/**
 * Single-use, expiring tokens delivered by email. The raw token exists only in
 * the email; the database keeps its hash. Issuing a new token retires any
 * outstanding one for the same user and purpose, so only the latest link works.
 */
export function createOneTimeTokens({ prisma, now = () => new Date() }: OneTimeTokenDeps) {
  return {
    async issue(
      userId: string,
      purpose: OneTimeTokenPurpose,
      ttlSeconds: number,
      db: Db = prisma,
    ): Promise<string> {
      const token = generateSecureToken();
      const issuedAt = now();

      await db.oneTimeToken.updateMany({
        where: { userId, purpose, usedAt: null },
        data: { usedAt: issuedAt },
      });
      await db.oneTimeToken.create({
        data: {
          userId,
          purpose,
          tokenHash: hashToken(token),
          expiresAt: new Date(issuedAt.getTime() + ttlSeconds * 1000),
        },
      });
      return token;
    },

    /**
     * Redeems a token exactly once. Returns the user id, or undefined if the
     * token is unknown, for another purpose, expired or already used. The
     * claim is a single conditional UPDATE, so two concurrent redemptions of
     * the same token can't both succeed.
     */
    async consume(
      token: string,
      purpose: OneTimeTokenPurpose,
      db: Db = prisma,
    ): Promise<string | undefined> {
      const at = now();
      const tokenHash = hashToken(token);

      const { count } = await db.oneTimeToken.updateMany({
        where: { tokenHash, purpose, usedAt: null, expiresAt: { gt: at } },
        data: { usedAt: at },
      });
      if (count === 0) return undefined;

      const row = await db.oneTimeToken.findUnique({
        where: { tokenHash },
        select: { userId: true },
      });
      return row?.userId;
    },

    /** Retires every outstanding token of a purpose, e.g. once a password is reset. */
    async retireAll(userId: string, purpose: OneTimeTokenPurpose, db: Db = prisma): Promise<void> {
      await db.oneTimeToken.updateMany({
        where: { userId, purpose, usedAt: null },
        data: { usedAt: now() },
      });
    },

    /** When the latest token of this purpose was issued, for resend cooldowns. */
    async lastIssuedAt(userId: string, purpose: OneTimeTokenPurpose): Promise<Date | undefined> {
      const latest = await prisma.oneTimeToken.findFirst({
        where: { userId, purpose },
        orderBy: { createdAt: 'desc' },
        select: { createdAt: true },
      });
      return latest?.createdAt;
    },
  };
}

export type OneTimeTokens = ReturnType<typeof createOneTimeTokens>;
