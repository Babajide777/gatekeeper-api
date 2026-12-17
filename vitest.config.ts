import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/server.ts', 'src/generated/**'],
      reporter: ['text', 'html', 'lcov'],
    },
    projects: [
      {
        // No external services needed: pure logic plus in-process HTTP tests.
        extends: true,
        test: {
          name: 'unit',
          include: ['test/unit/**/*.test.ts', 'test/integration/**/*.test.ts'],
        },
      },
      {
        // Needs a real PostgreSQL. The global setup resets a dedicated test
        // database and applies all migrations before any test file runs.
        extends: true,
        test: {
          name: 'db',
          include: ['test/db/**/*.test.ts'],
          globalSetup: ['test/db/global-setup.ts'],
          // Files share one database, so run them one at a time.
          fileParallelism: false,
          hookTimeout: 60_000,
        },
      },
      {
        // Needs PostgreSQL *and* Redis: the real cache, queue, worker and SMTP.
        extends: true,
        test: {
          name: 'redis',
          include: ['test/redis/**/*.test.ts'],
          globalSetup: ['test/db/global-setup.ts'],
          fileParallelism: false,
          hookTimeout: 60_000,
          testTimeout: 20_000,
        },
      },
    ],
  },
});
