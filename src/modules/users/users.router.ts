import { Router } from 'express';
import { sendPage } from '../../lib/http.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/require-role.js';
import type { TokenService } from '../auth/tokens.js';
import { listUsersQuerySchema } from './users.schemas.js';
import type { UsersService } from './users.service.js';

export interface UsersRouterDeps {
  users: UsersService;
  tokens: TokenService;
}

/** Mounted at /api/v1/users. Every route is admin-only. */
export function createUsersRouter({ users, tokens }: UsersRouterDeps): Router {
  const router = Router();
  router.use(authenticate(tokens), requireRole('ADMIN'));

  router.get('/', async (req, res) => {
    const query = listUsersQuerySchema.parse(req.query);
    const { page, cacheHit } = await users.list(query);
    // Lets clients and tests see the cache working; it carries no user data.
    res.setHeader('X-Cache', cacheHit ? 'HIT' : 'MISS');
    sendPage(res, page.users, page.meta);
  });

  return router;
}
