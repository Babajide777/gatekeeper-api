import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/generated/**',
        // Process entry points and their wiring run in child processes in
        // test/redis/processes.test.ts, where in-process coverage can't see them.
        'src/server.ts',
        'src/worker.ts',
        'src/config/load.ts',
        'src/lib/process.ts',
        // Type declarations only.
        'src/types/**',
      ],
      reporter: ['text-summary', 'text', 'html', 'lcov'],
      // CI fails if coverage drops below these. Raise them as it grows.
      thresholds: {
        statements: 95,
        branches: 88,
        functions: 95,
        lines: 95,
      },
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
