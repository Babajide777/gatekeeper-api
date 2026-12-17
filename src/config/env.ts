import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

  DATABASE_URL: z.url({
    protocol: /^postgres(ql)?$/,
    error: 'must be a postgres:// or postgresql:// connection URL',
  }),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'must be at least 32 characters (generate with: openssl rand -base64 48)'),
  JWT_ISSUER: z.string().min(1).default('gatekeeper-api'),
  JWT_AUDIENCE: z.string().min(1).default('gatekeeper-api'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3_600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),

  /** Serve Swagger UI at /docs. Defaults to on everywhere except production. */
  API_DOCS_ENABLED: z.stringbool().optional(),

  REDIS_URL: z.url({
    protocol: /^rediss?$/,
    error: 'must be a redis:// or rediss:// connection URL',
  }),

  SMTP_HOST: z.string().min(1).default('localhost'),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
  /** true = implicit TLS (usually port 465). false = plain, upgraded by STARTTLS if offered. */
  SMTP_SECURE: z.stringbool().default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().min(3).default('Gatekeeper <no-reply@gatekeeper.local>'),

  /** Base URL of the web app that email links point to. */
  FRONTEND_URL: z.url({ protocol: /^https?$/ }).default('http://localhost:3000'),
  EMAIL_VERIFICATION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  /** Short on purpose: a reset link is a password-equivalent until used. */
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(1_440).default(30),

  /** How long a page of the admin user list may be served from Redis. */
  USERS_CACHE_TTL_SECONDS: z.coerce.number().int().min(1).max(3_600).default(60),

  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
  /** Port of the worker's own /health and /ready endpoints. */
  WORKER_PORT: z.coerce.number().int().min(1).max(65_535).default(4001),
});

export type Env = z.infer<typeof envSchema>;

export interface Config {
  readonly env: Env['NODE_ENV'];
  readonly isProduction: boolean;
  readonly server: {
    readonly host: string;
    readonly port: number;
    readonly shutdownTimeoutMs: number;
  };
  readonly log: {
    readonly level: Env['LOG_LEVEL'];
    readonly pretty: boolean;
  };
  readonly database: {
    readonly url: string;
    readonly poolMax: number;
  };
  readonly auth: {
    readonly accessTokenSecret: string;
    readonly issuer: string;
    readonly audience: string;
    readonly accessTokenTtlSeconds: number;
    readonly refreshTokenTtlSeconds: number;
    /** Send the refresh cookie over HTTPS only. On in production. */
    readonly secureCookies: boolean;
  };
  readonly docs: {
    readonly enabled: boolean;
  };
  readonly redis: {
    readonly url: string;
  };
  readonly mail: {
    readonly host: string;
    readonly port: number;
    readonly secure: boolean;
    readonly user: string | undefined;
    readonly password: string | undefined;
    readonly from: string;
  };
  readonly frontendUrl: string;
  readonly emailVerificationTtlSeconds: number;
  readonly passwordResetTtlSeconds: number;
  readonly worker: {
    readonly concurrency: number;
    readonly port: number;
  };
  readonly cache: {
    readonly usersTtlSeconds: number;
  };
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/**
 * Parses and validates environment variables into a typed, immutable config.
 *
 * This is a pure function of its input rather than a module that reads
 * `process.env` on import. Only the entry points (server, later the worker)
 * call it with the real environment; tests pass whatever values they need, so
 * no module ever crashes just because it was imported.
 */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(source);

  if (!parsed.success) {
    throw new ConfigError(`Invalid environment configuration:\n${z.prettifyError(parsed.error)}`);
  }

  const env = parsed.data;

  return Object.freeze({
    env: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    server: Object.freeze({
      host: env.HOST,
      port: env.PORT,
      shutdownTimeoutMs: env.SHUTDOWN_TIMEOUT_MS,
    }),
    log: Object.freeze({
      level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
      pretty: env.NODE_ENV === 'development',
    }),
    database: Object.freeze({
      url: env.DATABASE_URL,
      poolMax: env.DATABASE_POOL_MAX,
    }),
    auth: Object.freeze({
      accessTokenSecret: env.JWT_ACCESS_SECRET,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenTtlSeconds: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60,
      secureCookies: env.NODE_ENV === 'production',
    }),
    docs: Object.freeze({
      enabled: env.API_DOCS_ENABLED ?? env.NODE_ENV !== 'production',
    }),
    redis: Object.freeze({ url: env.REDIS_URL }),
    mail: Object.freeze({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      user: env.SMTP_USER,
      password: env.SMTP_PASSWORD,
      from: env.MAIL_FROM,
    }),
    frontendUrl: env.FRONTEND_URL.replace(/\/+$/, ''),
    emailVerificationTtlSeconds: env.EMAIL_VERIFICATION_TTL_HOURS * 60 * 60,
    passwordResetTtlSeconds: env.PASSWORD_RESET_TTL_MINUTES * 60,
    worker: Object.freeze({
      concurrency: env.WORKER_CONCURRENCY,
      port: env.WORKER_PORT,
    }),
    cache: Object.freeze({ usersTtlSeconds: env.USERS_CACHE_TTL_SECONDS }),
  });
}
