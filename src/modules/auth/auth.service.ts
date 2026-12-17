import { randomUUID } from 'node:crypto';
import type { Config } from '../../config/env.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AppError, conflict } from '../../lib/errors.js';
import type { Logger } from '../../lib/logger.js';
import { hashPassword, needsRehash, verifyPassword } from '../../lib/password.js';
import type { PrismaClient } from '../../lib/prisma.js';
import type { EmailJobs } from '../../jobs/email/email.queue.js';
import type { UsersService } from '../users/users.service.js';
import { publicUserSelect, type PublicUser } from '../users/user.dto.js';
import type {
  ForgotPasswordInput,
  LoginInput,
  ResendVerificationInput,
  ResetPasswordInput,
  SignupInput,
  VerifyEmailInput,
} from './auth.schemas.js';
import { createOneTimeTokens } from './one-time-tokens.js';
import {
  generateRefreshToken,
  hashRefreshToken,
  type AccessTokenClaims,
  type TokenService,
} from './tokens.js';

/** Where a session was created from; stored for the user's security history. */
export interface ClientInfo {
  userAgent?: string | undefined;
  ip?: string | undefined;
}

/** Everything a client needs after login or refresh. */
export interface AuthResult {
  user: PublicUser;
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
  /** The session row behind this refresh token. */
  sessionId: string;
}

export interface AuthServiceDeps {
  prisma: PrismaClient;
  config: Config;
  tokens: TokenService;
  logger: Logger;
  emailJobs: EmailJobs;
  /** Used to invalidate cached user listings when an account changes. */
  users: Pick<UsersService, 'invalidate'>;
  /** Injectable clock so tests can move time without fake timers. */
  now?: () => Date;
}

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
const emailNotVerified = () =>
  new AppError(
    403,
    'EMAIL_NOT_VERIFIED',
    'Verify your email address before logging in. You can request a new link if it expired.',
  );
const invalidVerificationToken = () =>
  new AppError(400, 'INVALID_VERIFICATION_TOKEN', 'Verification link is invalid or has expired');
const invalidResetToken = () =>
  new AppError(400, 'INVALID_RESET_TOKEN', 'Password reset link is invalid or has expired');

/** Minimum gap between two emails of the same kind (verification, reset) to one account. */
export const EMAIL_COOLDOWN_SECONDS = 60;

export const invalidRefreshToken = () =>
  new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired');
const refreshTokenReused = () =>
  new AppError(401, 'REFRESH_TOKEN_REUSED', 'Refresh token was already used; please log in again');

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

function truncate(value: string | undefined, max: number): string | null {
  return value ? value.slice(0, max) : null;
}

export function createAuthService(deps: AuthServiceDeps) {
  const { prisma, config, tokens, logger, emailJobs, users, now = () => new Date() } = deps;
  const refreshTtlMs = config.auth.refreshTokenTtlSeconds * 1000;
  const oneTimeTokens = createOneTimeTokens({ prisma, now });

  /**
   * Queues an email without letting a queue outage fail the request that
   * triggered it: the account change has already been committed, and every
   * email here can be re-triggered (resend verification, next login).
   */
  async function enqueue(description: string, task: () => Promise<void>): Promise<void> {
    try {
      await task();
    } catch (err) {
      logger.error({ err }, `Failed to queue ${description}`);
    }
  }

  // Hashed once, lazily. Login verifies against it when the email is unknown,
  // so "no such user" costs the same time as "wrong password" and response
  // timing can't be used to discover which emails are registered.
  let dummyHash: Promise<string> | undefined;
  const getDummyHash = () => (dummyHash ??= hashPassword(randomUUID()));

  /** Creates a session row and issues the token pair for it. */
  async function issueTokens(
    user: PublicUser,
    familyId: string,
    client: ClientInfo,
    db: Prisma.TransactionClient | PrismaClient = prisma,
  ): Promise<AuthResult> {
    const refreshToken = generateRefreshToken();
    const refreshTokenExpiresAt = new Date(now().getTime() + refreshTtlMs);

    const session = await db.session.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt: refreshTokenExpiresAt,
        userAgent: truncate(client.userAgent, 512),
        ip: truncate(client.ip, 45),
      },
      select: { id: true },
    });

    const claims: AccessTokenClaims = { userId: user.id, role: user.role, sessionId: session.id };
    return {
      user,
      accessToken: await tokens.signAccessToken(claims),
      accessTokenExpiresIn: config.auth.accessTokenTtlSeconds,
      refreshToken,
      refreshTokenExpiresAt,
      sessionId: session.id,
    };
  }

  /** True if an email of this kind went to the user too recently to send another. */
  async function inCooldown(
    userId: string,
    purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET',
  ): Promise<boolean> {
    const lastSent = await oneTimeTokens.lastIssuedAt(userId, purpose);
    return !!lastSent && now().getTime() - lastSent.getTime() < EMAIL_COOLDOWN_SECONDS * 1000;
  }

  /** Revokes every live token from one login. Returns how many were revoked. */
  async function revokeFamily(familyId: string): Promise<number> {
    const { count } = await prisma.session.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: now(), revokedReason: 'REUSE_DETECTED' },
    });
    return count;
  }

  return {
    async signup(input: SignupInput): Promise<PublicUser> {
      const passwordHash = await hashPassword(input.password);
      let user: PublicUser;
      try {
        user = await prisma.user.create({
          data: { email: input.email, name: input.name, passwordHash },
          select: publicUserSelect,
        });
      } catch (err) {
        // Rely on the unique index rather than a check-then-insert, which
        // would race when two signups for the same email arrive together.
        if (isUniqueViolation(err)) throw conflict('An account with this email already exists');
        throw err;
      }

      await users.invalidate();
      await enqueue('verification email', () =>
        emailJobs.sendVerificationEmail({ userId: user.id }),
      );
      return user;
    },

    async login(input: LoginInput, client: ClientInfo): Promise<AuthResult> {
      const user = await prisma.user.findUnique({
        where: { email: input.email },
        select: { ...publicUserSelect, passwordHash: true },
      });

      if (!user) {
        await verifyPassword(await getDummyHash(), input.password);
        throw invalidCredentials();
      }
      if (!(await verifyPassword(user.passwordHash, input.password))) {
        throw invalidCredentials();
      }
      // Checked only after the password, so this reveals nothing about an
      // account to someone who doesn't already know its password.
      if (!user.emailVerifiedAt) throw emailNotVerified();

      const { passwordHash, ...publicUser } = user;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: now(),
          // Transparently upgrade hashes made under an older, weaker policy.
          ...(needsRehash(passwordHash) && { passwordHash: await hashPassword(input.password) }),
        },
      });

      const result = await issueTokens(publicUser, randomUUID(), client);
      await enqueue('login notification', () =>
        emailJobs.sendLoginNotification(
          {
            userId: user.id,
            at: now().toISOString(),
            ...(client.ip && { ip: client.ip }),
            ...(client.userAgent && { userAgent: client.userAgent }),
          },
          result.sessionId,
        ),
      );
      return result;
    },

    /**
     * Redeems the token from a verification email. Consuming the token and
     * marking the user verified happen in one transaction.
     */
    async verifyEmail(input: VerifyEmailInput): Promise<PublicUser> {
      const user = await prisma.$transaction(async (tx) => {
        const userId = await oneTimeTokens.consume(input.token, 'EMAIL_VERIFICATION', tx);
        if (!userId) return undefined;
        return tx.user.update({
          where: { id: userId },
          data: { emailVerifiedAt: now() },
          select: publicUserSelect,
        });
      });
      if (!user) throw invalidVerificationToken();
      await users.invalidate();

      await enqueue('welcome email', () => emailJobs.sendWelcomeEmail({ userId: user.id }));
      return user;
    },

    /**
     * Sends a fresh verification link if the email belongs to an unverified
     * account and the last one wasn't sent moments ago. Callers always get the
     * same answer, so this can't be used to discover which emails exist.
     */
    async resendVerification(input: ResendVerificationInput): Promise<void> {
      const user = await prisma.user.findUnique({
        where: { email: input.email },
        select: { id: true, emailVerifiedAt: true },
      });
      if (!user || user.emailVerifiedAt) return;

      if (await inCooldown(user.id, 'EMAIL_VERIFICATION')) return;
      await enqueue('verification email', () =>
        emailJobs.sendVerificationEmail({ userId: user.id }),
      );
    },

    /**
     * Emails a reset link if the address has an account. Same answer either
     * way, so it can't be used to discover which emails are registered.
     */
    async forgotPassword(input: ForgotPasswordInput): Promise<void> {
      const user = await prisma.user.findUnique({
        where: { email: input.email },
        select: { id: true },
      });
      if (!user) return;
      if (await inCooldown(user.id, 'PASSWORD_RESET')) return;
      await enqueue('password reset email', () =>
        emailJobs.sendPasswordResetEmail({ userId: user.id }),
      );
    },

    /**
     * Sets a new password from a reset link. In one transaction: the token is
     * redeemed, the password replaced, any other reset links retired and every
     * session revoked, so whoever may have had the old password is signed out
     * everywhere. Opening the emailed link also proves the address, so an
     * unverified account becomes verified.
     */
    async resetPassword(input: ResetPasswordInput, client: ClientInfo): Promise<void> {
      const passwordHash = await hashPassword(input.password);
      const at = now();

      const userId = await prisma.$transaction(async (tx) => {
        const id = await oneTimeTokens.consume(input.token, 'PASSWORD_RESET', tx);
        if (!id) return undefined;

        const user = await tx.user.findUniqueOrThrow({
          where: { id },
          select: { emailVerifiedAt: true },
        });
        await tx.user.update({
          where: { id },
          data: { passwordHash, emailVerifiedAt: user.emailVerifiedAt ?? at },
        });
        await oneTimeTokens.retireAll(id, 'PASSWORD_RESET', tx);
        await tx.session.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: at, revokedReason: 'PASSWORD_RESET' },
        });
        return id;
      });
      if (!userId) throw invalidResetToken();
      // A reset can verify the account, which the listing shows.
      await users.invalidate();

      await enqueue('password changed notification', () =>
        emailJobs.sendPasswordChangedNotification({
          userId,
          at: at.toISOString(),
          ...(client.ip && { ip: client.ip }),
        }),
      );
    },

    /**
     * Exchanges a refresh token for a new pair (rotation). Each refresh token
     * works exactly once. Presenting one that was already rotated means two
     * parties hold it, so the whole family is revoked and both must log in again.
     */
    async refresh(refreshToken: string, client: ClientInfo): Promise<AuthResult> {
      const session = await prisma.session.findUnique({
        where: { tokenHash: hashRefreshToken(refreshToken) },
        select: {
          id: true,
          familyId: true,
          expiresAt: true,
          revokedAt: true,
          revokedReason: true,
          user: { select: publicUserSelect },
        },
      });

      if (!session) throw invalidRefreshToken();

      if (session.revokedAt) {
        if (session.revokedReason === 'ROTATED') {
          const revoked = await revokeFamily(session.familyId);
          logger.warn(
            { userId: session.user.id, familyId: session.familyId, revoked },
            'Refresh token reuse detected; session family revoked',
          );
          throw refreshTokenReused();
        }
        // Logged out (or already revoked for reuse): simply no longer valid.
        throw invalidRefreshToken();
      }

      if (session.expiresAt <= now()) throw invalidRefreshToken();

      const rotated = await prisma.$transaction(async (tx) => {
        // Claim the old token atomically. If a concurrent request rotated it a
        // moment earlier, zero rows match and this request lost the race.
        const { count } = await tx.session.updateMany({
          where: { id: session.id, revokedAt: null },
          data: { revokedAt: now(), revokedReason: 'ROTATED' },
        });
        if (count === 0) return undefined;
        return issueTokens(session.user, session.familyId, client, tx);
      });

      if (!rotated) {
        await revokeFamily(session.familyId);
        logger.warn(
          { userId: session.user.id, familyId: session.familyId },
          'Concurrent refresh of the same token; session family revoked',
        );
        throw refreshTokenReused();
      }
      return rotated;
    },

    /** Revokes the session behind a refresh token. Idempotent; never throws for bad tokens. */
    async logout(refreshToken: string): Promise<void> {
      await prisma.session.updateMany({
        where: { tokenHash: hashRefreshToken(refreshToken), revokedAt: null },
        data: { revokedAt: now(), revokedReason: 'LOGOUT' },
      });
    },

    /** Revokes every session the user has, on every device. */
    async logoutAll(userId: string): Promise<number> {
      const { count } = await prisma.session.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now(), revokedReason: 'LOGOUT_ALL' },
      });
      return count;
    },

    async getUser(userId: string): Promise<PublicUser> {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: publicUserSelect,
      });
      // The token is valid but the account is gone (e.g. deleted by an admin).
      if (!user) throw new AppError(401, 'INVALID_TOKEN', 'Access token is invalid');
      return user;
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
