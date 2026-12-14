import type { Response } from 'express';

/**
 * The response envelope. Every successful response body is `{ data }`; every
 * failure is `{ error }` (see middleware/error-handler.ts). Clients can tell
 * them apart by the key alone, and the HTTP status stays the source of truth.
 * `meta` is reserved for collection-level information such as pagination.
 */
export interface DataBody<T> {
  data: T;
  meta?: Record<string, unknown>;
}

export function sendData(res: Response, data: unknown, status = 200): void {
  res.status(status).json({ data } satisfies DataBody<unknown>);
}
