import type { RequestHandler } from 'express';
import helmet from 'helmet';

/**
 * Security headers for API responses: helmet's defaults (no MIME sniffing,
 * HSTS, strict referrer policy, cross-origin isolation headers) plus the
 * strictest Content Security Policy, as OWASP recommends for REST APIs.
 *
 * A JSON response never needs to load anything, so `default-src 'none'` costs
 * nothing, and it neutralises any response a browser is tricked into
 * rendering as a page. Framing is forbidden outright.
 */
export function securityHeaders(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'none'"],
        'frame-ancestors': ["'none'"],
      },
    },
    xFrameOptions: { action: 'deny' },
  });
}

/**
 * Swagger UI is the only HTML page the API serves, so it gets helmet's default
 * page policy instead: its own scripts, inline styles and data: images.
 * `upgrade-insecure-requests` is dropped because the docs are served over
 * plain HTTP in local development.
 */
export function docsSecurityHeaders(): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      directives: { 'upgrade-insecure-requests': null },
    },
  });
}
