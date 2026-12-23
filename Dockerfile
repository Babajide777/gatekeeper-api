# syntax=docker/dockerfile:1

# One image runs both the API and the worker; Compose picks the command.
# Comments must sit on their own lines: a Dockerfile has no end-of-line comments.

ARG NODE_VERSION=22

# ---- Stage 1: build ---------------------------------------------------------
# Debian slim, not Alpine: argon2 is a native module and its prebuilt binaries
# target glibc. Build and runtime use the same base so those binaries match.
FROM node:${NODE_VERSION}-slim AS build
WORKDIR /app

# Dependency manifests first, so this slow layer is reused until they change.
# The cache mount keeps npm's download cache between builds.
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

# Then the source. `npm run build` runs `prisma generate` (which needs
# prisma/schema.prisma) and compiles TypeScript into dist/.
COPY . .
RUN npm run build

# This stage keeps dev dependencies (the Prisma CLI, tsx), so Compose also uses
# it for one-off tasks: migrations and seeding.

# ---- Stage 2: runtime -------------------------------------------------------
FROM node:${NODE_VERSION}-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app

# --omit=optional as well as dev: @prisma/client lists the Prisma CLI and
# TypeScript as optional peers, and npm would otherwise install them (~275 MB).
# The only other thing dropped is an optional native speed-up for BullMQ's
# serialiser, which falls back to plain JavaScript.
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --omit=optional

# Remove the package managers bundled with the Node image. The container only
# ever runs `node`, so npm, npx and corepack are dead weight in production and
# carry their own dependency tree of vulnerabilities (they account for every
# finding the image scan reported). The build stage keeps them for the
# migrate and seed tasks.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack

# Only the compiled output comes across: no source, tests or dev tooling.
COPY --from=build /app/dist ./dist

# The node user exists in the official image; never run as root.
USER node

# Documentation only; Compose decides what is published. 4000 = API, 4001 = worker health.
EXPOSE 4000 4001

# Exec form: node is PID 1 and receives SIGTERM directly, so graceful shutdown works.
CMD ["node", "dist/server.js"]
