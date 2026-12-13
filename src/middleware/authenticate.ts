import type { Request, RequestHandler } from 'express';
import { AppError, unauthorized } from '../lib/errors.js';
import type { AccessTokenClaims, TokenService } from '../modules/auth/tokens.js';

const BEARER = /^Bearer\s+(\S+)$/i;

/**
 * Requires a valid access token in `Authorization: Bearer <token>` and exposes
 * its claims as `req.auth`. Failures are 401s that carry a WWW-Authenticate
 * header, as RFC 6750 specifies for bearer tokens.
 */
export function authenticate(tokens: TokenService): RequestHandler {
  return async (req, res, next) => {
    const match = BEARER.exec(req.headers.authorization ?? '');
    const token = match?.[1];

    if (!token) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      throw unauthorized();
    }

    try {
      req.auth = await tokens.verifyAccessToken(token);
    } catch (err) {
      if (err instanceof AppError) {
        res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
      }
      throw err;
    }
    next();
  };
}

/** Reads the caller's claims inside a route that sits behind `authenticate`. */
export function getAuth(req: Request): AccessTokenClaims {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
