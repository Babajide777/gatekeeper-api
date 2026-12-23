import cors from 'cors';
import type { RequestHandler } from 'express';
import type { Config } from '../config/env.js';

/**
 * Lets the configured browser origins (the frontend) call the API with
 * credentials, which the refresh cookie needs. Every other origin gets no CORS
 * headers, so browsers block it from reading responses.
 *
 * CORS is a browser rule, not authentication: curl and servers ignore it.
 * The access token and the SameSite=Strict cookie are what protect the API.
 */
export function corsPolicy(config: Config): RequestHandler {
  const allowed = new Set(config.http.corsOrigins);

  return cors({
    origin: (origin, callback) => {
      // Requests without an Origin header (curl, server-to-server, same-origin
      // navigation) aren't cross-origin browser requests; let them through.
      callback(null, origin === undefined || allowed.has(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'X-Cache', 'RateLimit', 'RateLimit-Policy', 'Retry-After'],
    // Browsers may cache the preflight answer for 10 minutes.
    maxAge: 600,
  });
}
