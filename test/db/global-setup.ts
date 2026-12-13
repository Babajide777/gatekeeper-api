import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { TEST_DATABASE_URL } from '../helpers/env.js';

// Run the Prisma CLI through the current Node binary rather than `npx`. On
// Windows `npx` is a .cmd shim that can't be spawned without a shell; invoking
// the CLI's entry file directly works the same on every OS.
const PRISMA_CLI = resolve('node_modules/prisma/build/index.js');

/**
 * Drops the test database's schema and applies every migration from scratch,
 * so the db tests always run against exactly what `prisma migrate deploy`
 * would produce in production.
 */
export default function setup(): void {
  if (!/_test\b/.test(new URL(TEST_DATABASE_URL).pathname)) {
    throw new Error(
      `Refusing to reset "${TEST_DATABASE_URL}": the test database name must end in _test.`,
    );
  }

  execFileSync(process.execPath, [PRISMA_CLI, 'migrate', 'reset', '--force'], {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
  });
}
