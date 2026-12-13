import { randomUUID } from 'node:crypto';
import type { Config } from '../../config/env.js';
import { Prisma } from '../../generated/prisma/client.js';
import { AppError, conflict } from '../../lib/errors.js';
import type { Logger } from '../../lib/logger.js';
import { hashPassword, needsRehash, verifyPassword } from '../../lib/password.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { publicUserSelect, type PublicUser } from '../users/user.dto.js';
import type { LoginInput, SignupInput } from './auth.schemas.js';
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
}

export interface AuthServiceDeps {
  prisma: PrismaClient;
  config: Config;
  tokens: TokenService;
  logger: Logger;
  /** Injectable clock so tests can move time without fake timers. */
  now?: () => Date;
}

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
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
  const { prisma, config, tokens, logger, now = () => new Date() } = deps;
  const refreshTtlMs = config.auth.refreshTokenTtlSeconds * 1000;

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
    };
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
      try {
        return await prisma.user.create({
          data: { email: input.email, name: input.name, passwordHash },
          select: publicUserSelect,
        });
      } catch (err) {
        // Rely on the unique index rather than a check-then-insert, which
        // would race when two signups for the same email arrive together.
        if (isUniqueViolation(err)) throw conflict('An account with this email already exists');
        throw err;
      }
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

      const { passwordHash, ...publicUser } = user;
      await prisma.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: now(),
          // Transparently upgrade hashes made under an older, weaker policy.
          ...(needsRehash(passwordHash) && { passwordHash: await hashPassword(input.password) }),
        },
      });

      return issueTokens(publicUser, randomUUID(), client);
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
