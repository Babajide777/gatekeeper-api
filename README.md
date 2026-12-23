# gatekeeper-api

[![CI](https://github.com/Babajide777/gatekeeper-api/actions/workflows/ci.yml/badge.svg)](https://github.com/Babajide777/gatekeeper-api/actions/workflows/ci.yml)

A production-grade authentication API: accounts, email verification, sessions with refresh-token rotation, password reset and admin user management, with the operational groundwork a real service needs. Built with Express 5 and TypeScript, backed by PostgreSQL and Redis, and shipped as one Docker image that runs as an API and a background worker.

## Highlights

- **Auth done properly.** argon2id hashing, 15-minute JWT access tokens, single-use refresh tokens in an httpOnly `SameSite=Strict` cookie with reuse detection that revokes the whole session family, and no account enumeration anywhere.
- **Background email pipeline.** A separate BullMQ worker sends verification, welcome, sign-in and password emails with retries. No secrets ever sit in the queue, and an outage of the queue never fails a request.
- **Built to run.** Zod-validated config, structured JSON logs with request IDs, liveness and readiness probes, graceful shutdown, Redis-backed rate limits, strict security headers and CORS.
- **Admin API.** Role-based access, cursor-paginated user listing, and Redis cache-aside with O(1) invalidation.
- **Documented and tested.** OpenAPI 3.1 and Swagger UI generated from the same Zod schemas that validate requests; 243 tests against real PostgreSQL and Redis, including the real processes, at ~98% line coverage with an enforced gate in CI.
- **Containerised and hardened.** Multi-stage, non-root image, scanned with Trivy and published to GHCR by CI with an SBOM; containers run read-only with no capabilities and bounded resources. Compose runs dependencies only or the full stack, plus optional queue and Redis inspection tools.

## Stack

Express 5 · TypeScript (strict) · Prisma 7 + PostgreSQL 18 · Redis 8 · BullMQ · Nodemailer · Zod · OpenAPI 3.1 / Swagger UI · Vitest + Supertest · Docker · GitHub Actions

## Contents

[Architecture](#architecture) · [Getting started](#getting-started) · [Configuration](#configuration) · [API](#api) · [Security](#security) · [Database](#database) · [Operational behaviour](#operational-behaviour) · [Testing](#testing) · [Continuous integration](#continuous-integration) · [Design decisions](#design-decisions) · [Project structure](#project-structure)

## Architecture

Two processes from one codebase and one image:

- **API** (`src/server.ts`, port 4000) handles HTTP. Anything slow or failure-prone, like sending email, is put on a queue instead of being done inside the request.
- **Worker** (`src/worker.ts`, port 4001 for its health checks only) takes jobs off the queue and sends the emails, retrying with backoff when the mail server fails.

```
client ──HTTP──▶ API ──▶ PostgreSQL
                  │
                  └─ enqueue ─▶ Redis (BullMQ) ─▶ Worker ──SMTP──▶ Mailpit / mail provider
                                                    │
                                                    └──▶ PostgreSQL
```

If the worker is down, jobs wait in Redis and are delivered when it returns. If Redis is down, the API keeps serving (signup and login still work), `/ready` reports it, and the affected emails can be re-triggered.

## Getting started

Requires Node 22, PostgreSQL 16+, Redis 7+ and an SMTP server (Mailpit in development).

```bash
nvm use                    # Node 22
npm ci
cp .env.example .env       # defaults match compose.yaml; change ADMIN_PASSWORD
docker compose up -d       # dependencies, data in named volumes
npm run db:migrate         # apply migrations and generate the Prisma client
npm run db:seed            # create the first admin account
npm run dev                # API on :4000, docs at /docs
npm run dev:worker         # worker, in a second terminal
```

Emails land in Mailpit at http://localhost:8025.

### Running everything in Docker

The same `compose.yaml` can run the whole stack, with nothing on your machine but Docker:

```bash
cp .env.example .env                                 # secrets and settings are read from here
docker compose --profile app up -d --build           # db, redis, mailpit, migrate, api, worker
docker compose run --rm migrate npx prisma db seed   # create the admin (once)
docker compose --profile app ps                      # wait for api and worker to be healthy
docker compose --profile app logs -f api worker      # follow the logs
docker compose --profile app down                    # stop (add -v to also delete data)
```

How it fits together:

- **One image, two processes.** The Dockerfile builds a slim runtime image with only compiled code and production dependencies, running as a non-root user. `api` runs `node dist/server.js`; `worker` runs `node dist/worker.js` from the same image.
- **Migrations run first.** `migrate` uses the Dockerfile's build stage (which still has the Prisma CLI), applies pending migrations and exits. `api` and `worker` start only after it succeeds and after `db` and `redis` are healthy.
- **Hostnames.** Containers read `.env` but override the hosts with service names (`db`, `redis`, `mailpit`), because inside a container `localhost` is the container itself.
- **Healthchecks** call `/health` with Node's built-in `fetch`, since the slim image has no curl.
- **Production mode.** Containers run with `NODE_ENV=production` (JSON logs, Secure cookies), with Swagger switched back on for local use.
- **Hardened like production.** `api` and `worker` run with a **read-only root filesystem** (the app writes nothing to disk; `/tmp` is a small in-memory mount), **all Linux capabilities dropped**, `no-new-privileges`, CPU, memory and process limits, rotated logs, and a 15 s stop grace period. That's longer than the app's 10 s shutdown timeout, so Docker never kills it mid-drain.

Without `--profile app`, Compose starts only the dependencies, for running the app on the host with hot reload.

### Inspection tools

```bash
docker compose --profile tools up -d
```

- **Bull Board** at http://localhost:3001: queues, job payloads, failures and retries.
- **Redis Insight** at http://localhost:5540: keys, commands and memory, already connected to the Compose Redis.

They need only Redis, so they work alongside either the host workflow or `--profile app`.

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

## API

Interactive docs: **http://localhost:4000/docs** (Swagger UI), with the raw OpenAPI 3.1 spec at `/docs/openapi.json`.

To test protected endpoints there: call **login**, copy `accessToken` from the response, click **Authorize** and paste it. The refresh cookie is stored and sent by your browser, so **refresh** and **logout** work straight from the page.

The spec is generated from the same Zod schemas that validate requests, and tests parse real responses against the documented response schemas, so the docs can't drift from the code. Docs are on by default everywhere except production (`API_DOCS_ENABLED`).

All endpoints are under `/api/v1`.

### Response envelope

Every JSON response has exactly one top-level key. Successes are `{ data }` and failures are `{ error }`, and the HTTP status code is always the source of truth:

```json
{ "data": { "user": { "id": "…", "email": "ada@example.com" } } }
```

```json
{
  "error": {
    "code": "INVALID_CREDENTIALS",
    "message": "Email or password is incorrect",
    "requestId": "3f2c…"
  }
}
```

`error.code` is stable and meant for programs to branch on; `error.message` is for humans and may change. `requestId` matches the `x-request-id` header and the server logs. Collection endpoints will add a `meta` object (e.g. pagination) next to `data`. `204 No Content` responses have no body. A test checks that every documented response follows this envelope.

| Method | Path               | Auth           | Description                                                                 |
| ------ | ------------------ | -------------- | --------------------------------------------------------------------------- |
| `POST` | `/auth/signup`     | –              | Create an account (`email`, `name`, `password` ≥ 12 chars) → `201 { user }` |
| `POST` | `/auth/login`      | –              | → `{ user, accessToken, tokenType, expiresIn }` and sets the refresh cookie |
| `POST` | `/auth/refresh`    | refresh cookie | Rotates the refresh token and returns a new access token                    |
| `POST` | `/auth/logout`     | refresh cookie | Revokes this session and clears the cookie → `204`                          |
| `POST` | `/auth/logout-all` | Bearer         | Revokes every session for the user, on all devices → `204`                  |
| `GET`  | `/auth/me`         | Bearer         | The current user                                                            |

### Roles and the users list

- **Roles.** Every account is `USER` or `ADMIN`; signup always creates `USER`, and the first admin comes from `npm run db:seed`. `requireRole('ADMIN')` guards admin routes after `authenticate`, returning `401` without a token and `403 FORBIDDEN` with the wrong role. The role travels in the access token, so a role change takes effect when the user's current token expires (at most 15 minutes).
- **Cursor pagination.** `GET /users` returns newest first. Pass `meta.nextCursor` back as `cursor` for the next page; it is `null` on the last page. Pages are keyset queries on `(created_at, id)`, backed by an index, so every page costs the same however deep you go, and rows added in the meantime never cause duplicates or gaps. The cursor is opaque (base64url).
- **Caching.** Cache-aside in Redis: each page is cached for `USERS_CACHE_TTL_SECONDS` (60 s), and the `X-Cache` header says `HIT` or `MISS`. Signup, email verification and password reset invalidate the whole namespace with a single `INCR` of a version number embedded in every key, so stale pages become unreachable at once and expire by themselves; nothing has to scan or delete keys. If Redis is unavailable, the cache fails open and pages come straight from Postgres.

### Emails

| Trigger        | Email                       | Notes                                                                           |
| -------------- | --------------------------- | ------------------------------------------------------------------------------- |
| Signup, resend | Verify your email address   | Link to `FRONTEND_URL/verify-email?token=…`; single use, 24 h, newest link only |
| Verification   | Your account is ready       | Sent once per account (fixed job id)                                            |
| Every login    | New sign-in to your account | Time, IP and device                                                             |

- **No secrets in Redis.** Jobs carry only ids. Verification and reset tokens are generated by the worker at send time and stored only as hashes.
- **Purpose-bound tokens.** A verification token can't reset a password, and vice versa.
- **Retries.** 5 attempts with exponential backoff from 5 s. Jobs that can never succeed (unknown job, bad payload, deleted user) are dropped instead of retried.
- **Email never blocks the request.** If the queue is unreachable, signup and login still succeed and the failure is logged. Verification can be re-requested at any time.
- **No enumeration.** `resend-verification` and `forgot-password` answer the same way for every address, and login reports `EMAIL_NOT_VERIFIED` only after the correct password.

### Password reset

1. `POST /auth/forgot-password` emails a link valid for 30 minutes. Requesting again within a minute sends nothing new; a later request invalidates the earlier link.
2. `POST /auth/reset-password` with the link's `token` and a new password. In one transaction it redeems the token, replaces the password hash, retires any other reset links and revokes **every** session, so anyone holding the old password or a stolen refresh token is signed out everywhere.
3. A "your password was changed" email follows. Opening the link also proves the address, so an unverified account becomes verified.

In development, open **Mailpit at http://localhost:8025** to read every email. Swagger's verify-email endpoint takes the `token` from the link in the verification email.

### How authentication works

- **Two tokens.** A short-lived **access token** (JWT, HS256, 15 minutes) is returned in the response body; the client keeps it in memory and sends it as `Authorization: Bearer …`. A long-lived **refresh token** (256 random bits) lives only in an `httpOnly`, `SameSite=Strict` cookie scoped to `/api/v1/auth`, so page scripts can't read it and other sites can't make the browser send it.
- **Stateless access, stateful refresh.** Access tokens are verified without a database lookup, which is why they're short-lived. Refresh tokens are sessions in Postgres, stored only as SHA-256 hashes.
- **Rotation with reuse detection.** Every refresh token works exactly once; using it returns a new one in the same _family_. Presenting a token that was already rotated means two parties hold it, so the entire family is revoked and the user must log in again. A concurrent double-refresh is resolved atomically: one wins, the other is treated as reuse.
- **No account enumeration on login.** Unknown emails and wrong passwords return the same error after the same amount of hashing work.
- **Known trade-off.** After logout, an already-issued access token stays valid until it expires (at most 15 minutes). Shorter TTLs or a deny-list would close that window at the cost of more refreshes or a lookup per request.

## Security

### Rate limits

Counters live in Redis, so every API instance shares them. Exceeding one returns `429 RATE_LIMITED` in the usual error envelope, with IETF `RateLimit` / `RateLimit-Policy` headers and `Retry-After`. If Redis is unavailable the limiter lets requests through rather than locking everyone out.

| Scope                                         | Limit        | Why                                                                     |
| --------------------------------------------- | ------------ | ----------------------------------------------------------------------- |
| Every `/api/v1` request, per IP               | 300 / 15 min | Ceiling against floods and scrapers                                     |
| Login, per IP                                 | 20 / 15 min  | Password guessing from one machine                                      |
| **Failed** logins, per account                | 5 / 15 min   | Distributed guessing against one account; successful logins never count |
| Signup, per IP                                | 10 / hour    | Mass account creation                                                   |
| Resend verification + forgot password, per IP | 10 / hour    | Email bombing (on top of the per-account one-minute cooldown)           |
| Verify email + reset password, per IP         | 20 / 15 min  | Token guessing (already infeasible at 256 bits)                         |
| Refresh, per IP                               | 60 / 15 min  | A client needs about four an hour                                       |

Health probes and Swagger are never limited.

### Headers, CORS and proxies

- **Security headers (helmet).** API responses carry `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, the strictest policy, because JSON never needs to load anything. They also carry `X-Frame-Options: DENY`, `nosniff`, HSTS and `Referrer-Policy: no-referrer`. Swagger UI, the one HTML page, gets helmet's standard page policy instead.
- **CORS.** Only `CORS_ORIGINS` (default: `FRONTEND_URL`) may call the API from a browser with credentials; other origins get no CORS headers, so browsers block them. CORS only governs browsers, so it complements authentication rather than replacing it.
- **Cookies across ports.** `localhost:3000` and `localhost:4000` are the same _site_, so the `SameSite=Strict` refresh cookie still flows. The frontend must call with `credentials: 'include'`.
- **Behind a proxy**, set `TRUST_PROXY` to the number of proxies in front of the app (usually `1`). Otherwise `req.ip` is the proxy's address and every client shares one rate-limit bucket. Setting it higher than reality lets clients spoof their IP with `X-Forwarded-For`; a test checks that spoofing has no effect with the default.

## Database

- **Prisma 7 with the `pg` driver adapter.** There is no query-engine binary at runtime; the client is generated into `src/generated/prisma` (git-ignored) by `prisma generate`, which every relevant script runs first.
- **Migrations** live in `prisma/migrations` and are committed. Development uses `prisma migrate dev`; deployments use `prisma migrate deploy`, which only applies pending migrations and never resets data.
- **Conventions.** UUIDv7 primary keys (unguessable but time-ordered), snake_case tables and columns, `timestamptz` everywhere, and emails normalised to lower case before storage so the unique index is effectively case-insensitive.
- **Passwords** are hashed with argon2id using OWASP's baseline parameters. Hashes made under weaker parameters are upgraded transparently on the next login.
- **Seeding** creates the first admin from environment variables. Re-running it never overwrites an existing password.

## Operational behaviour

- **Health probes.** `GET /health` is liveness: it reports whether the process can serve HTTP, and never touches dependencies. The API starts even if the database is down and recovers by itself when it returns. `GET /ready` is readiness: it checks every dependency with a timeout, returns `503 NOT_READY` listing each dependency's state in `error.details.checks`, and returns `503 SHUTTING_DOWN` as soon as shutdown begins.
- **Graceful shutdown.** On `SIGTERM` or `SIGINT` the API fails readiness, stops accepting connections, lets in-flight requests finish, then closes resources newest-first. If that takes longer than `SHUTDOWN_TIMEOUT_MS`, remaining connections are destroyed and the process exits non-zero.
- **Logging.** Logs are newline-delimited JSON on stdout (pretty-printed in development). Every line carries a request ID, which is also returned in the `x-request-id` header and in every error body. Credentials, cookies and tokens are redacted.
- **Errors.** Every error response uses the `{ error }` envelope above. Unexpected errors return a generic `500`; the details go to the logs only.

## Testing

243 tests in three groups, picked by what each needs to run:

| Group   | Needs              | What it covers                                                                                                                                                                                        |
| ------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unit`  | nothing            | Pure logic (config, tokens, templates, pagination, cursors) and the HTTP app in-process: errors, health, request IDs, docs, security headers, CORS, graceful shutdown                                 |
| `db`    | PostgreSQL         | Every endpoint against a real database: auth, rotation and reuse detection, verification, password reset, RBAC, pagination, caching, rate limits, email job processing                                |
| `redis` | PostgreSQL + Redis | The real Redis cache and rate-limit store, the email pipeline through BullMQ to SMTP, and the **real API and worker processes** booted as Docker runs them, driven over HTTP and stopped with SIGTERM |

```bash
npm test                 # unit + db
npm run test:redis       # redis group
npm run test:all         # everything
npm run test:coverage    # everything, with coverage thresholds enforced
```

Principles the suite follows:

- **Real dependencies where behaviour depends on them.** Postgres and Redis are never mocked in the `db` and `redis` groups; constraints, transactions and races run against the real thing. Fakes (an in-memory queue, cache and mailer) are used only where the test is about the API's own logic.
- **Contract tests.** Responses are parsed with the same Zod schemas that generate the OpenAPI document, and a spec-level test checks that every documented response uses the `{ data }` / `{ error }` envelope, so docs and behaviour can't drift.
- **Failure paths are first-class.** Redis or the queue going down, SMTP failures and retries, expired and reused tokens, concurrent signups and refreshes (including a deterministically forced race), shutdown timeouts.
- **Coverage gate.** About 98% of lines and 90% of branches; `test:coverage` fails below 95% lines and statements, 95% functions and 88% branches. Entry points are excluded from the in-process numbers because the process tests exercise them in child processes.

## Continuous integration

Every push to `main` and every pull request runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml) on Ubuntu, with PostgreSQL 18 and Redis 8 as service containers (the same versions as Compose):

1. `npm ci` with the npm cache, then generate the Prisma client
2. Format check, lint (type-aware ESLint), typecheck and build
3. Every test group with the coverage gate; the HTML/LCOV report is uploaded as an artifact
4. `npm audit` of production dependencies, failing on high severity

Once those pass, a second job handles the image:

5. Build the runtime image with Buildx, caching layers in GitHub Actions so code-only changes skip the dependency install
6. Scan it with Trivy: the full report goes to the repository's **Security → Code scanning** tab, and the job fails on any HIGH or CRITICAL vulnerability that has a fix available
7. On `main` only, publish it to GitHub Container Registry as `ghcr.io/babajide777/gatekeeper-api` (tagged `latest` and with the short commit SHA), with an SBOM and build provenance attached

```bash
docker pull ghcr.io/babajide777/gatekeeper-api:latest
```

Permissions are least-privilege per job (read-only by default; the image job may also write packages and security events). Superseded runs are cancelled, and third-party actions are pinned to full commit SHAs, so a moved or compromised tag can't change what runs. Dependabot opens weekly PRs for npm packages, GitHub Actions and the Docker base image, so updates arrive already tested.

## Design decisions

The choices that shaped the codebase, and what each one trades off:

| Decision                                                                  | Why                                                                                                         | Trade-off                                                                     |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Stateless JWT access tokens, stateful refresh sessions in Postgres        | No database hit to authenticate a request; sessions stay durable and auditable, and survive a Redis restart | A revoked session's access token lives until it expires (≤ 15 min)            |
| Refresh-token families with reuse detection                               | A replayed token reveals theft; revoking the family kicks out both copies                                   | A legitimate client that double-submits a refresh is logged out               |
| A monolith plus a worker, not microservices                               | One codebase, one database, one image; email can't slow down or crash HTTP                                  | The worker scales with the same code, not independently                       |
| Worker generates email tokens at send time                                | No usable secret is ever stored in Redis                                                                    | A retried job issues a fresh link, invalidating the previous one              |
| Queue failures don't fail the request                                     | Signup and login stay up when Redis is down                                                                 | Without an outbox, an email can be lost; every email here can be re-triggered |
| Keyset pagination with opaque cursors                                     | Constant cost per page and no duplicates or gaps as data changes                                            | No "jump to page 7"                                                           |
| Versioned cache namespaces                                                | Invalidation is one `INCR`; no key scans, no delete races                                                   | Orphaned entries linger until their TTL                                       |
| Rate limits and cache fail open                                           | A Redis outage degrades protection, not availability                                                        | Brief windows without rate limiting during an outage                          |
| Config as a pure `loadConfig()`, dependencies injected into `createApp()` | Every module is testable without the environment or real services                                           | Slightly more wiring in the entry points                                      |
| `{ data }` / `{ error }` envelope with stable error codes                 | One client-side code path; clients branch on `error.code`, not messages                                     | A little more nesting than bare resources                                     |

Possible next steps: a transactional outbox for guaranteed email delivery, OpenTelemetry tracing and metrics, TOTP two-factor auth, account deletion and data export, and deploying the published image.

## Project structure

```
.github/            CI workflow and Dependabot configuration
Dockerfile          multi-stage image for the API and worker
compose.yaml        dependencies by default; the full stack with --profile app
prisma/
  schema.prisma     data model
  migrations/       committed SQL migrations
  seed.ts           idempotent admin seed
src/
  app.ts            builds the Express app (no listen) — imported by tests
  server.ts         process entry point: listen, signals, shutdown
  config/           env parsing and validation
  lib/              shared infrastructure: logger, prisma, redis, cache, mailer, pagination
  middleware/       cross-cutting Express middleware
  modules/<feature>/  router, service, Zod schemas and OpenAPI docs per feature
  worker.ts         worker entry point: queue consumer + its own health endpoints
  jobs/<type>/      one folder per kind of background job
    email/          payload schemas, queue (API side), processor (worker side)
      templates/    one file per email, plus the shared layout
test/
  unit/             pure logic, no I/O
  integration/      HTTP-level tests against the real app (no services needed)
  db/               tests against a real PostgreSQL test database
  redis/            real Redis: the cache, and the email pipeline through BullMQ and SMTP
```
