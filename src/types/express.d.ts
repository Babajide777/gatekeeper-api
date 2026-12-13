import type { AccessTokenClaims } from '../modules/auth/tokens.js';

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by the `authenticate` middleware once the access token is verified. */
    auth?: AccessTokenClaims;
  }
}
