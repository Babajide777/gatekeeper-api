import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma 7's CLI no longer loads .env on its own. Load it here so db:migrate,
// db:seed and db:studio pick up DATABASE_URL locally. Variables already set in
// the environment (CI, containers) take precedence over the file.
if (existsSync('.env')) {
  process.loadEnvFile('.env');
}

/**
 * Configuration for the Prisma CLI (generate, migrate, seed). The running app
 * does not read this file; it builds its own client in src/lib/prisma.ts.
 *
 * DATABASE_URL is read leniently here because `prisma generate` doesn't need a
 * database. Commands that do (migrate, seed) fail with a clear error if it's missing.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
