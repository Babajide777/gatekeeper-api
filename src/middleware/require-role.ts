import type { RequestHandler } from 'express';
import type { Role } from '../generated/prisma/client.js';
import { forbidden } from '../lib/errors.js';
import { getAuth } from './authenticate.js';

/**
 * Allows the request only if the caller has one of `roles`. Must sit after
 * `authenticate`, which provides the caller's claims.
 *
 * The role comes from the access token, so a role change takes effect when the
 * user's current access token expires (at most ACCESS_TOKEN_TTL_SECONDS).
 */
export function requireRole(...roles: [Role, ...Role[]]): RequestHandler {
  return (req, _res, next) => {
    if (!roles.includes(getAuth(req).role)) throw forbidden();
    next();
  };
}
