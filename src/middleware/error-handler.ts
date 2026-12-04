import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';

export interface ErrorBody {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: unknown;
  };
}

/** Errors raised by express.json() carry a string `type` and an HTTP status. */
interface BodyParserError extends Error {
  type: string;
  status: number;
}

function isBodyParserError(err: unknown): err is BodyParserError {
  return err instanceof Error && typeof (err as Partial<BodyParserError>).type === 'string';
}

/** Maps any error we understand to an AppError; returns undefined for bugs. */
function toAppError(err: unknown): AppError | undefined {
  if (err instanceof AppError) return err;

  if (err instanceof ZodError) {
    return new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', err.issues);
  }

  if (isBodyParserError(err)) {
    switch (err.type) {
      case 'entity.parse.failed':
        return new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
      case 'entity.too.large':
        return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
      case 'encoding.unsupported':
      case 'charset.unsupported':
        return new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported request encoding');
    }
  }

  return undefined;
}

/**
 * The single place errors become HTTP responses. Every error response has the
 * same shape and carries the request ID for debugging. Stack traces and
 * internal messages never reach the client; they go to the logs.
 */
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
  // Response already started: delegate to Express, which closes the connection.
  if (res.headersSent) {
    next(err);
    return;
  }

  // Always a string: request-logger's genReqId only ever produces strings.
  const requestId = typeof req.id === 'string' ? req.id : 'unknown';
  const known = toAppError(err);

  if (!known) {
    // pino-http logs res.err (with stack) on the request's completion line.
    res.err = err instanceof Error ? err : new Error(String(err));
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred', requestId },
    } satisfies ErrorBody);
    return;
  }

  const body: ErrorBody = { error: { code: known.code, message: known.message, requestId } };
  if (known.details !== undefined) body.error.details = known.details;

  res.status(known.statusCode).json(body);
};
