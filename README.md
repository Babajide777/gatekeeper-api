# gatekeeper-api

Production-grade authentication API built with Express 5 and TypeScript.

> Work in progress — built in reviewed steps. See the roadmap below.

## Stack

Express 5 · TypeScript (strict) · Prisma + PostgreSQL · Redis · BullMQ · Nodemailer · Zod · Vitest + Supertest

## Getting started

```bash
nvm use            # Node 22
npm ci
cp .env.example .env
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

## Project structure

```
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
  integration/      HTTP-level tests against the real app
```

## Roadmap

- [x] 1. Scaffold — tooling, structure, scripts
- [ ] 2. Skeleton — config, logging, errors, health, graceful shutdown
- [ ] 3. Database — Prisma schema, migrations, admin seed
- [ ] 4. Core auth — signup, login, refresh rotation, logout
- [ ] 5. Email pipeline — BullMQ worker, verification and notification emails
- [ ] 6. Password reset
- [ ] 7. Users — RBAC, paginated admin listing, Redis caching
- [ ] 8. Hardening — helmet, CORS, rate limiting
- [ ] 9. Swagger — OpenAPI generated from Zod schemas
- [ ] 10. Full test suite
- [ ] 11. CI and documentation
