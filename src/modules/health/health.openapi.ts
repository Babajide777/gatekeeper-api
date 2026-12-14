import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { dataResponse, errorResponse } from '../../lib/openapi.js';

const tags = ['Health'];

const readinessSchema = z
  .object({
    status: z.literal('ready'),
    checks: z.record(z.string(), z.enum(['up', 'down'])).meta({ examples: [{ database: 'up' }] }),
  })
  .meta({ id: 'Readiness' });

export const healthPaths: ZodOpenApiPathsObject = {
  '/health': {
    get: {
      tags,
      summary: 'Liveness probe',
      description: 'Is the process able to serve HTTP? Never checks dependencies.',
      security: [],
      responses: {
        '200': dataResponse(
          'Alive',
          z.object({ status: z.literal('ok'), uptimeSeconds: z.number().int() }),
        ),
      },
    },
  },
  '/ready': {
    get: {
      tags,
      summary: 'Readiness probe',
      description: 'Can this instance do useful work? Checks every dependency.',
      security: [],
      responses: {
        '200': dataResponse('Ready', readinessSchema),
        '503': errorResponse(
          'A dependency is down (`NOT_READY`, with `details.checks`) or the process is shutting down (`SHUTTING_DOWN`)',
        ),
      },
    },
  },
};
