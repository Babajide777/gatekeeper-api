import { createDocument } from 'zod-openapi';
import { authPaths } from '../auth/auth.openapi.js';
import { REFRESH_COOKIE } from '../auth/auth.router.js';
import { healthPaths } from '../health/health.openapi.js';
import { usersPaths } from '../users/users.openapi.js';

/**
 * Builds the OpenAPI 3.1 document from the same Zod schemas the routes use to
 * validate requests, so the documented contract and the enforced one are the
 * same code. Each module owns the description of its own paths.
 */
export function createOpenApiDocument() {
  return createDocument({
    openapi: '3.1.0',
    info: {
      title: 'gatekeeper-api',
      version: '1.0.0',
      description:
        'Authentication API. To call protected endpoints: log in, copy `accessToken`, click **Authorize** and paste it. The refresh cookie is handled by your browser.',
    },
    tags: [
      { name: 'Auth', description: 'Accounts, sessions and tokens' },
      { name: 'Users', description: 'User administration (admin only)' },
      { name: 'Health', description: 'Probes for orchestrators and load balancers' },
    ],
    paths: { ...healthPaths, ...authPaths, ...usersPaths },
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        refreshCookie: { type: 'apiKey', in: 'cookie', name: REFRESH_COOKIE },
      },
    },
  });
}
