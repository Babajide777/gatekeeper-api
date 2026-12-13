import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { createOpenApiDocument } from './openapi.js';

/**
 * Mounted at /docs: Swagger UI at /docs and the raw spec at /docs/openapi.json.
 * Disabled in production by default (API_DOCS_ENABLED).
 */
export function createDocsRouter(): Router {
  const document = createOpenApiDocument();
  const router = Router();

  router.get('/openapi.json', (_req, res) => {
    res.json(document);
  });

  router.use(
    '/',
    swaggerUi.serve,
    swaggerUi.setup(document, {
      customSiteTitle: 'gatekeeper-api docs',
      swaggerOptions: {
        // Keep the pasted access token across page reloads.
        persistAuthorization: true,
        displayRequestDuration: true,
      },
    }),
  );

  return router;
}
