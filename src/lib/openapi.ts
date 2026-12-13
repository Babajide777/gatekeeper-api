import { z } from 'zod';
import type { ZodOpenApiResponseObject } from 'zod-openapi';

/** The one error shape every endpoint returns (see middleware/error-handler.ts). */
export const errorResponseSchema = z
  .object({
    error: z.object({
      code: z.string().meta({ examples: ['VALIDATION_ERROR'] }),
      message: z.string().meta({ examples: ['Request validation failed'] }),
      requestId: z.string().meta({ examples: ['0d6c7f3e-5b1a-4f8e-9d2c-3a4b5c6d7e8f'] }),
      details: z.unknown().optional().meta({
        description: 'Extra context, e.g. the list of validation issues',
      }),
    }),
  })
  .meta({ id: 'ErrorResponse' });

/** Shorthand for documenting an error status with the standard body. */
export function errorResponse(description: string): ZodOpenApiResponseObject {
  return {
    description,
    content: { 'application/json': { schema: errorResponseSchema } },
  };
}
