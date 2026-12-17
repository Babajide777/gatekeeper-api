import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { errorResponse, pageEnvelope } from '../../lib/openapi.js';
import { publicUserSchema } from './user.dto.js';
import { listUsersQuerySchema } from './users.schemas.js';

/** Full body of GET /users. Tests parse real responses with it. */
export const userPageResponseSchema = pageEnvelope(publicUserSchema).meta({
  id: 'UserPageResponse',
});

export const usersPaths: ZodOpenApiPathsObject = {
  '/api/v1/users': {
    get: {
      tags: ['Users'],
      summary: 'List users (admin only)',
      description:
        'Newest first, with cursor pagination: pass `meta.nextCursor` from one page as `cursor` to get the next. Pages are cached in Redis for 60 seconds and invalidated whenever users change; the `X-Cache` response header says `HIT` or `MISS`.',
      security: [{ bearerAuth: [] }],
      requestParams: { query: listUsersQuerySchema },
      responses: {
        '200': {
          description: 'A page of users',
          headers: {
            'X-Cache': {
              description: '`HIT` if served from the cache, `MISS` if read from the database',
              schema: { type: 'string', enum: ['HIT', 'MISS'] },
            },
          },
          content: { 'application/json': { schema: userPageResponseSchema } },
        },
        '400': errorResponse('Bad `limit` (`VALIDATION_ERROR`) or `cursor` (`INVALID_CURSOR`)'),
        '401': errorResponse('Missing, invalid or expired access token'),
        '403': errorResponse('The caller is not an admin (`FORBIDDEN`)'),
      },
    },
  },
};
