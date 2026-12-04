import { pino, type Logger } from 'pino';
import type { Config } from '../config/env.js';

export type { Logger };

/** Paths scrubbed from every log line so secrets never reach log storage. */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.token',
  '*.refreshToken',
  '*.accessToken',
];

export function createLogger(config: Config): Logger {
  return pino({
    level: config.log.level,
    base: { service: 'gatekeeper-api', env: config.env },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Pretty output is a development convenience only. Everywhere else the
    // logger writes newline-delimited JSON to stdout for the platform to collect.
    ...(config.log.pretty && {
      transport: {
        target: 'pino-pretty',
        options: { singleLine: true, translateTime: 'SYS:HH:MM:ss' },
      },
    }),
  });
}
