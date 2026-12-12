import { execFileSync } from 'node:child_process';
import { TEST_DATABASE_URL } from '../helpers/env.js';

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

  execFileSync('npx', ['prisma', 'migrate', 'reset', '--force'], {
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'pipe',
  });
}
