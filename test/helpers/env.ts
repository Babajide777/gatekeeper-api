/**
 * The database the db test project runs against. It is dropped and rebuilt on
 * every run, so it must never point at a database you care about.
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://gatekeeper:gatekeeper@localhost:5432/gatekeeper_test';
