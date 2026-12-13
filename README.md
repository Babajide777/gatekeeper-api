# gatekeeper-api

Production-grade authentication API built with Express 5 and TypeScript.

> Work in progress — built in reviewed steps. See the roadmap below.

## Stack

Express 5 · TypeScript (strict) · Prisma + PostgreSQL · Redis · BullMQ · Nodemailer · Zod · Vitest + Supertest

## Getting started

Requires Node 22 and Docker (or your own PostgreSQL 16+).

```bash
nvm use                    # Node 22
npm ci
cp .env.example .env       # defaults match compose.yaml; change ADMIN_PASSWORD
docker compose up -d       # PostgreSQL 18 on 127.0.0.1:5433, data in a named volume
npm run db:migrate         # apply migrations (and generate the Prisma client)
npm run db:seed            # create the first admin account
npm run dev
```

## Scripts

| Script                                      | Purpose                                                    |
| ------------------------------------------- | ---------------------------------------------------------- |
| `npm run dev`                               | Run with hot reload (tsx watch), loading `.env` if present |
| `npm run build`                             | Compile `src/` to `dist/`                                  |
| `npm start`                                 | Run the compiled build                                     |
| `npm run check`                             | Format check, lint, typecheck and tests — what CI runs     |
| `npm test` / `test:watch` / `test:coverage` | Vitest                                                     |

## Configuration

All configuration comes from environment variables, validated with Zod at startup. An invalid value stops the process immediately with a readable error instead of failing later at runtime. See [`.env.example`](.env.example) for every variable and its default.

| Variable              | Default       | Notes                                                   |
| --------------------- | ------------- | ------------------------------------------------------- |
| `NODE_ENV`            | `development` | `development` \| `test` \| `production`                 |
| `HOST`                | `0.0.0.0`     | Interface to bind; must be `0.0.0.0` inside a container |
| `PORT`                | `4000`        |                                                         |
| `LOG_LEVEL`           | `info`        | Forced to `silent` under test                           |
| `SHUTDOWN_TIMEOUT_MS` | `10000`       | Grace period for in-flight requests on shutdown         |

## Database

- **Prisma 7 with the `pg` driver adapter.** There is no query-engine binary at runtime; the client is generated into `src/generated/prisma` (git-ignored) by `prisma generate`, which every relevant script runs first.
- **Migrations** live in `prisma/migrations` and are committed. Development uses `prisma migrate dev`; deployments use `prisma migrate deploy`, which only applies pending migrations and never resets data.
- **Conventions.** UUIDv7 primary keys (unguessable but time-ordered), snake_case tables and columns, `timestamptz` everywhere, and emails normalised to lower case before storage so the unique index is effectively case-insensitive.
- **Passwords** are hashed with argon2id using OWASP's baseline parameters.
- **Seeding** creates the first admin from environment variables. Re-running it never overwrites an existing password.

## Operational behaviour

- **Health probes.** `GET /health` is liveness: it reports whether the process can serve HTTP, and never touches dependencies. The API starts even if the database is down and recovers by itself when it returns. `GET /ready` is readiness: it checks every dependency with a timeout, returns `503` naming whatever is down, and returns `503` as soon as shutdown begins.
- **Graceful shutdown.** On `SIGTERM` or `SIGINT` the API fails readiness, stops accepting connections, lets in-flight requests finish, then closes resources newest-first. If that takes longer than `SHUTDOWN_TIMEOUT_MS`, remaining connections are destroyed and the process exits non-zero.
- **Logging.** Logs are newline-delimited JSON on stdout (pretty-printed in development). Every line carries a request ID, which is also returned in the `x-request-id` header and in every error body. Credentials, cookies and tokens are redacted.
- **Errors.** Every error response has the same shape. Unexpected errors return a generic `500`; the details go to the logs only.

```json
{ "error": { "code": "NOT_FOUND", "message": "Route GET /nope not found", "requestId": "3f2c…" } }
```

## Project structure

```
compose.yaml        local development dependencies (PostgreSQL)
prisma/
  schema.prisma     data model
  migrations/       committed SQL migrations
  seed.ts           idempotent admin seed
src/
  app.ts            builds the Express app (no listen) — imported by tests
  server.ts         process entry point: listen, signals, shutdown
  config/           env parsing and validation
  lib/              shared infrastructure clients (logger, prisma, redis, queue)
  middleware/       cross-cutting Express middleware
  modules/<feature>/  routes, controller, service, schemas per feature
  jobs/             queue definitions and the worker entry point
test/
  unit/             pure logic, no I/O
  integration/      HTTP-level tests against the real app (no services needed)
  db/               tests against a real PostgreSQL test database
```

## Roadmap

- [x] 1. Scaffold — tooling, structure, scripts
- [x] 2. Skeleton — config, logging, errors, health, graceful shutdown
- [x] 3. Database — Prisma schema, migrations, admin seed
- [ ] 4. Core auth — signup, login, refresh rotation, logout
- [ ] 5. Email pipeline — BullMQ worker, verification and notification emails
- [ ] 6. Password reset
- [ ] 7. Users — RBAC, paginated admin listing, Redis caching
- [ ] 8. Hardening — helmet, CORS, rate limiting
- [ ] 9. Swagger — OpenAPI generated from Zod schemas
- [ ] 10. Full test suite
- [ ] 11. CI and documentation
