import type { Request, RequestHandler } from 'express';
import { rateLimit, type Store } from 'express-rate-limit';
import type { Config } from '../config/env.js';
import { normalizeEmail } from '../lib/email.js';
import { AppError } from '../lib/errors.js';
import type { Logger } from '../lib/logger.js';

/**
 * Builds the store behind one limiter. Production uses Redis, so every API
 * instance shares the same counters; tests return undefined, which selects
 * express-rate-limit's in-memory store.
 */
export type RateLimitStoreFactory = (name: string) => Store | undefined;

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/**
 * Every limit in one place. Values are deliberately generous for real users
 * and tight for scripts: brute-forcing a password, mass signups and email
 * bombing all need far more requests than a person ever makes.
 */
export const RATE_LIMITS = {
  /** Every /api/v1 request, per IP: a ceiling against floods and scrapers. */
  api: { windowMs: 15 * MINUTE, limit: 300 },
  /** Login attempts per IP, whatever the account. */
  login: { windowMs: 15 * MINUTE, limit: 20 },
  /** Failed logins per account, whatever the IP: stops distributed guessing. */
  loginAccount: { windowMs: 15 * MINUTE, limit: 5 },
  /** Account creation per IP. */
  signup: { windowMs: HOUR, limit: 10 },
  /** Requests that send an email (resend verification, forgot password), per IP. */
  email: { windowMs: HOUR, limit: 10 },
  /** Redeeming emailed tokens (verify, reset), per IP. */
  tokenRedeem: { windowMs: 15 * MINUTE, limit: 20 },
  /** Refresh-token rotations per IP. A client needs about four an hour. */
  refresh: { windowMs: 15 * MINUTE, limit: 60 },
} as const;

export type RateLimitName = keyof typeof RATE_LIMITS;
export type RateLimiters = Record<RateLimitName, RequestHandler>;

/** The email a login is for, so failed attempts count against the account. */
function accountKey(req: Request): string {
  const body = req.body as { email?: unknown } | undefined;
  const email = typeof body?.email === 'string' ? normalizeEmail(body.email) : '';
  return `account:${email}`;
}

export interface RateLimitDeps {
  config: Config;
  logger: Logger;
  store: RateLimitStoreFactory;
}

export function createRateLimiters({ config, logger, store }: RateLimitDeps): RateLimiters {
  const log = logger.child({ component: 'rate-limit' });
  const disabled: RequestHandler = (_req, _res, next) => {
    next();
  };

  function limiter(name: RateLimitName, extra: Parameters<typeof rateLimit>[0] = {}) {
    if (!config.http.rateLimitEnabled) return disabled;

    const { windowMs, limit } = RATE_LIMITS[name];
    const backingStore = store(name);
    return rateLimit({
      windowMs,
      limit,
      ...(backingStore && { store: backingStore }),
      // IETF RateLimit / RateLimit-Policy headers; no legacy X-RateLimit-*.
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      identifier: name,
      // If Redis is down, let requests through rather than locking everyone out.
      passOnStoreError: true,
      handler: (req, _res, next) => {
        log.warn({ limiter: name, ip: req.ip, path: req.path }, 'Rate limit exceeded');
        next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.'));
      },
      ...extra,
    });
  }

  return {
    api: limiter('api'),
    login: limiter('login'),
    loginAccount: limiter('loginAccount', {
      keyGenerator: accountKey,
      // Only failures count, so a user who logs in successfully is never blocked.
      skipSuccessfulRequests: true,
    }),
    signup: limiter('signup'),
    email: limiter('email'),
    tokenRedeem: limiter('tokenRedeem'),
    refresh: limiter('refresh'),
  };
}
