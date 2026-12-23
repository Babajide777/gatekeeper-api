import { Router, type CookieOptions, type Request, type Response } from 'express';
import type { Config } from '../../config/env.js';
import { sendData } from '../../lib/http.js';
import { authenticate, getAuth } from '../../middleware/authenticate.js';
import type { RateLimiters } from '../../middleware/rate-limit.js';
import {
  forgotPasswordSchema,
  loginSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  signupSchema,
  verifyEmailSchema,
} from './auth.schemas.js';
import {
  invalidRefreshToken,
  type AuthResult,
  type AuthService,
  type ClientInfo,
} from './auth.service.js';
import type { TokenService } from './tokens.js';

export const REFRESH_COOKIE = 'refresh_token';
/** The refresh cookie is only ever sent to the auth routes, not the whole API. */
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export interface AuthRouterDeps {
  config: Config;
  auth: AuthService;
  tokens: TokenService;
  limits: RateLimiters;
}

function clientInfo(req: Request): ClientInfo {
  return { userAgent: req.get('user-agent'), ip: req.ip };
}

function readRefreshCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * Mounted at /api/v1/auth.
 *
 * The refresh token travels only in an httpOnly cookie, so page scripts (and
 * therefore XSS) can't read it. The access token goes in the response body;
 * the client keeps it in memory and sends it as a Bearer header.
 */
export function createAuthRouter({ config, auth, tokens, limits }: AuthRouterDeps): Router {
  const router = Router();

  const cookieOptions: CookieOptions = {
    httpOnly: true,
    secure: config.auth.secureCookies,
    // Strict: never sent on cross-site requests, which blocks CSRF against
    // /refresh and /logout.
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  };

  function sendTokens(res: Response, result: AuthResult, status = 200): void {
    res.cookie(REFRESH_COOKIE, result.refreshToken, {
      ...cookieOptions,
      expires: result.refreshTokenExpiresAt,
    });
    sendData(
      res,
      {
        user: result.user,
        accessToken: result.accessToken,
        tokenType: 'Bearer',
        expiresIn: result.accessTokenExpiresIn,
      },
      status,
    );
  }

  function clearRefreshCookie(res: Response): void {
    res.clearCookie(REFRESH_COOKIE, cookieOptions);
  }

  router.post('/signup', limits.signup, async (req, res) => {
    const input = signupSchema.parse(req.body);
    const user = await auth.signup(input);
    sendData(res, { user }, 201);
  });

  router.post('/login', limits.login, limits.loginAccount, async (req, res) => {
    const input = loginSchema.parse(req.body);
    sendTokens(res, await auth.login(input, clientInfo(req)));
  });

  router.post('/verify-email', limits.tokenRedeem, async (req, res) => {
    const input = verifyEmailSchema.parse(req.body);
    sendData(res, { user: await auth.verifyEmail(input) });
  });

  router.post('/resend-verification', limits.email, async (req, res) => {
    const input = resendVerificationSchema.parse(req.body);
    await auth.resendVerification(input);
    sendData(
      res,
      {
        message:
          'If that address belongs to an unverified account, a new verification link is on its way.',
      },
      202,
    );
  });

  router.post('/forgot-password', limits.email, async (req, res) => {
    const input = forgotPasswordSchema.parse(req.body);
    await auth.forgotPassword(input);
    sendData(
      res,
      { message: 'If that address has an account, a password reset link is on its way.' },
      202,
    );
  });

  router.post('/reset-password', limits.tokenRedeem, async (req, res) => {
    const input = resetPasswordSchema.parse(req.body);
    await auth.resetPassword(input, clientInfo(req));
    // Every session was revoked, including this browser's, so drop its cookie.
    clearRefreshCookie(res);
    sendData(res, {
      message: 'Your password has been changed. Log in with your new password.',
    });
  });

  router.post('/refresh', limits.refresh, async (req, res) => {
    try {
      const token = readRefreshCookie(req);
      if (!token) throw invalidRefreshToken();
      sendTokens(res, await auth.refresh(token, clientInfo(req)));
    } catch (err) {
      // A rejected refresh token is useless to the client; drop the cookie.
      clearRefreshCookie(res);
      throw err;
    }
  });

  router.post('/logout', async (req, res) => {
    const token = readRefreshCookie(req);
    if (token) await auth.logout(token);
    clearRefreshCookie(res);
    res.status(204).end();
  });

  router.post('/logout-all', authenticate(tokens), async (req, res) => {
    await auth.logoutAll(getAuth(req).userId);
    clearRefreshCookie(res);
    res.status(204).end();
  });

  router.get('/me', authenticate(tokens), async (req, res) => {
    sendData(res, { user: await auth.getUser(getAuth(req).userId) });
  });

  return router;
}
