import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pinoHttp } from 'pino-http';
import type { Logger } from '../lib/logger.js';

export const REQUEST_ID_HEADER = 'x-request-id';

// Accept an upstream ID (from a proxy or the frontend) only if it is short and
// boring; otherwise a client could inject arbitrary content into our logs.
const SAFE_REQUEST_ID = /^[\w.-]{1,128}$/;

const PROBE_PATHS = new Set(['/health', '/ready']);

function resolveRequestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers[REQUEST_ID_HEADER];
  const id =
    typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader(REQUEST_ID_HEADER, id);
  return id;
}

/**
 * Gives every request an ID (available as `req.id` and echoed in the
 * `x-request-id` response header), a child logger bound to that ID
 * (`req.log`), and one log line when the response completes.
 */
export function requestLogger(logger: Logger) {
  return pinoHttp({
    logger,
    genReqId: resolveRequestId,
    customLogLevel: (_req, res, err) => {
      if (err !== undefined || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    // Health probes arrive every few seconds; logging them only adds noise.
    autoLogging: { ignore: (req) => PROBE_PATHS.has(req.url ?? '') },
    serializers: {
      req: (req: IncomingMessage & { id: unknown }) => ({
        id: req.id,
        method: req.method,
        url: req.url,
      }),
      res: (res: ServerResponse) => ({ statusCode: res.statusCode }),
    },
  });
}
