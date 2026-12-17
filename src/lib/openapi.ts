import { z } from 'zod';
import type { ZodOpenApiResponseObject } from 'zod-openapi';

/** Wraps a payload schema in the `{ data }` success envelope (see lib/http.ts). */
export function dataEnvelope<T extends z.ZodType>(schema: T) {
  return z.object({ data: schema }).strict();
}

/** Wraps a list schema in the `{ data, meta }` collection envelope. */
export function pageEnvelope<T extends z.ZodType>(item: T) {
  return z
    .object({
      data: z.array(item),
      meta: z.object({
        limit: z.number().int(),
        nextCursor: z.string().nullable().meta({
          description: 'Pass as `cursor` for the next page; null on the last page',
        }),
      }),
    })
    .strict();
}

/** Shorthand for documenting a success status with an enveloped body. */
export function dataResponse(description: string, schema: z.ZodType): ZodOpenApiResponseObject {
  return {
    description,
    content: { 'application/json': { schema: dataEnvelope(schema) } },
  };
}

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
