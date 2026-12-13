import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';

const tags = ['Health'];

const readinessSchema = z
  .object({
    status: z.enum(['ready', 'not_ready', 'shutting_down']),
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
        '200': {
          description: 'Alive',
          content: {
            'application/json': {
              schema: z.object({ status: z.literal('ok'), uptimeSeconds: z.number().int() }),
            },
          },
        },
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
        '200': {
          description: 'Ready',
          content: { 'application/json': { schema: readinessSchema } },
        },
        '503': {
          description: 'A dependency is down, or the process is shutting down',
          content: { 'application/json': { schema: readinessSchema } },
        },
      },
    },
  },
};
