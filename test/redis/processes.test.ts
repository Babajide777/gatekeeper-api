import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_JWT_SECRET } from '../helpers/app.js';
import { TEST_DATABASE_URL } from '../helpers/env.js';
import { startSmtpCatcher, waitFor } from '../helpers/smtp.js';

/**
 * Boots the real entry points (src/server.ts and src/worker.ts) as separate
 * processes, exactly as Docker runs them, and drives them over HTTP and
 * signals. This is the only test that exercises config loading, process
 * signal handling and the wiring in the entry files.
 */
const REDIS_URL = (process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15').replace(
  /\/\d+$/,
  '/12',
);
const API_PORT = 4510;
const WORKER_PORT = 4511;

let smtp: Awaited<ReturnType<typeof startSmtpCatcher>>;

interface Running {
  child: ChildProcess;
  output: () => string;
}

function start(entry: string, env: Record<string, string>): Running {
  // Spawn node itself (not npx/tsx shims), so signals go straight to the app.
  const child = spawn(process.execPath, ['--import', 'tsx', entry], {
    env: { PATH: process.env.PATH ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  return { child, output: () => output };
}

async function stop({ child }: Running): Promise<number | null> {
  const exited = once(child, 'exit');
  child.kill('SIGTERM');
  const [code] = (await exited) as [number | null];
  return code;
}

async function waitForHttp(url: string, timeoutMs = 20_000): Promise<Response> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${url}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

const env = () => ({
  NODE_ENV: 'production',
  LOG_LEVEL: 'info',
  DATABASE_URL: TEST_DATABASE_URL,
  REDIS_URL,
  JWT_ACCESS_SECRET: TEST_JWT_SECRET,
  PORT: String(API_PORT),
  WORKER_PORT: String(WORKER_PORT),
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: String(smtp.port),
  SHUTDOWN_TIMEOUT_MS: '5000',
});

let api: Running;
let worker: Running;

beforeAll(async () => {
  smtp = await startSmtpCatcher();
  api = start('src/server.ts', env());
  worker = start('src/worker.ts', env());
  await Promise.all([
    waitForHttp(`http://127.0.0.1:${API_PORT}/ready`),
    waitForHttp(`http://127.0.0.1:${WORKER_PORT}/ready`),
  ]);
}, 40_000);

afterAll(async () => {
  for (const proc of [api, worker]) {
    if (proc.child.exitCode === null) proc.child.kill('SIGKILL');
  }
  await smtp.close();
});

describe('API and worker processes', () => {
  it('both report every dependency ready', async () => {
    const apiReady = await (await fetch(`http://127.0.0.1:${API_PORT}/ready`)).json();
    const workerReady = await (await fetch(`http://127.0.0.1:${WORKER_PORT}/ready`)).json();
    const expected = { data: { status: 'ready', checks: { database: 'up', redis: 'up' } } };
    expect(apiReady).toEqual(expected);
    expect(workerReady).toEqual(expected);
  });

  it('a signup on the API is emailed by the separate worker process', async () => {
    const email = `process-${Date.now()}@example.com`;
    const res = await fetch(`http://127.0.0.1:${API_PORT}/api/v1/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, name: 'Proc', password: 'a-long-enough-password' }),
    });
    expect(res.status).toBe(201);

    await waitFor(() => smtp.messages.some((m) => m.to.includes(email)), 15_000);
  });

  it('logs JSON lines with a request id in production mode', () => {
    const line = api
      .output()
      .split('\n')
      .find((l) => l.includes('"url":"/api/v1/auth/signup"'));
    expect(line).toBeDefined();
    expect(JSON.parse(line!)).toMatchObject({
      service: 'gatekeeper-api',
      req: { id: expect.any(String) },
    });
  });

  // Windows has no POSIX signals: child.kill('SIGTERM') terminates the process
  // outright, so graceful shutdown can only be observed on Linux and macOS
  // (which is what Docker and CI run).
  it.skipIf(process.platform === 'win32')(
    'shut down cleanly on SIGTERM with exit code 0',
    async () => {
      const [apiCode, workerCode] = await Promise.all([stop(api), stop(worker)]);
      expect(apiCode).toBe(0);
      expect(workerCode).toBe(0);
      expect(api.output()).toContain('Shutdown complete');
      expect(worker.output()).toContain('Shutdown complete');
    },
    15_000,
  );
});

describe('invalid configuration', () => {
  it('stops the process at boot with a readable message and exit code 1', async () => {
    const { JWT_ACCESS_SECRET: _omit, ...withoutSecret } = env();
    const proc = start('src/server.ts', { ...withoutSecret, PORT: '4512' });
    const [code] = (await once(proc.child, 'exit')) as [number | null];

    expect(code).toBe(1);
    expect(proc.output()).toContain('Invalid environment configuration');
    expect(proc.output()).toContain('JWT_ACCESS_SECRET');
  }, 20_000);
});
