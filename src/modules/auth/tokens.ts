import { createHash, randomBytes } from 'node:crypto';
import { errors as joseErrors, jwtVerify, SignJWT } from 'jose';
import type { Config } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';
import type { Role } from '../../generated/prisma/client.js';

const ALGORITHM = 'HS256';
const ROLES: readonly Role[] = ['USER', 'ADMIN'];

/** What an authenticated request knows about its caller. */
export interface AccessTokenClaims {
  userId: string;
  role: Role;
  /** The refresh session this access token was issued from. */
  sessionId: string;
}

export interface TokenService {
  signAccessToken(claims: AccessTokenClaims): Promise<string>;
  verifyAccessToken(token: string): Promise<AccessTokenClaims>;
}

/**
 * Access tokens are short-lived, stateless JWTs (HS256). They are verified
 * without touching the database, which is why they expire quickly: a revoked
 * session's access token stays valid for at most ACCESS_TOKEN_TTL_SECONDS.
 */
export function createTokenService(config: Config): TokenService {
  const { accessTokenSecret, issuer, audience, accessTokenTtlSeconds } = config.auth;
  const key = new TextEncoder().encode(accessTokenSecret);

  return {
    signAccessToken({ userId, role, sessionId }) {
      return new SignJWT({ role, sid: sessionId })
        .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
        .setSubject(userId)
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime(`${accessTokenTtlSeconds}s`)
        .sign(key);
    },

    async verifyAccessToken(token) {
      try {
        const { payload } = await jwtVerify(token, key, {
          // Pin the algorithm: never let the token's own header choose it.
          algorithms: [ALGORITHM],
          issuer,
          audience,
          requiredClaims: ['sub', 'sid', 'role', 'exp', 'iat'],
        });

        const { sub, sid, role } = payload;
        if (typeof sub !== 'string' || typeof sid !== 'string' || !ROLES.includes(role as Role)) {
          throw invalidToken();
        }
        return { userId: sub, sessionId: sid, role: role as Role };
      } catch (err) {
        if (err instanceof AppError) throw err;
        if (err instanceof joseErrors.JWTExpired) {
          throw new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired');
        }
        throw invalidToken();
      }
    },
  };
}

function invalidToken(): AppError {
  return new AppError(401, 'INVALID_TOKEN', 'Access token is invalid');
}

/**
 * Refresh tokens are opaque: 256 bits from the OS CSPRNG, base64url-encoded.
 * They carry no meaning on their own; the server looks them up by hash.
 */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * SHA-256 rather than argon2: the token is already 256 bits of randomness, so
 * there is nothing to brute-force and a slow hash would only add latency. A
 * fast, deterministic hash also lets us look sessions up by an indexed column.
 */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
