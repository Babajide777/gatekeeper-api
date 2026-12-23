import { once } from 'node:events';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLifecycle } from '../../src/lib/lifecycle.js';
import { createShutdown } from '../../src/lib/shutdown.js';
import { testLogger } from '../helpers/app.js';

let server: Server | undefined;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

/** A server whose only route responds after `delayMs`. */
async function startSlowServer(delayMs: number): Promise<{ server: Server; port: number }> {
  const s = createServer((_req, res) => {
    setTimeout(() => res.end('done'), delayMs);
  });
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  server = s;
  return { server: s, port: (s.address() as AddressInfo).port };
}

function get(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    httpRequest({ host: '127.0.0.1', port, path: '/' }, (res) => {
      let body = '';
      res.on('data', (chunk: Buffer) => (body += chunk.toString()));
      res.on('end', () => {
        resolve(body);
      });
    })
      .on('error', reject)
      .end();
  });
}

describe('createShutdown', () => {
  it('lets in-flight requests finish, then runs cleanup newest-first', async () => {
    const { server: s, port } = await startSlowServer(150);
    const order: string[] = [];
    const lifecycle = createLifecycle();
    const shutdown = createShutdown({
      server: s,
      lifecycle,
      logger: testLogger,
      timeoutMs: 2_000,
      cleanupTasks: [
        () => {
          order.push('database');
          return Promise.resolve();
        },
        () => {
          order.push('redis');
          return Promise.resolve();
        },
      ],
    });

    const inFlight = get(port);
    await new Promise((r) => setTimeout(r, 20)); // ensure the request has arrived

    const result = await shutdown('test');

    await expect(inFlight).resolves.toBe('done');
    expect(result).toBe('clean');
    expect(lifecycle.isShuttingDown).toBe(true);
    expect(order).toEqual(['redis', 'database']);
    expect(s.listening).toBe(false);
  });

  it('forces connections closed when draining exceeds the timeout', async () => {
    const { server: s, port } = await startSlowServer(5_000);
    const shutdown = createShutdown({
      server: s,
      lifecycle: createLifecycle(),
      logger: testLogger,
      timeoutMs: 100,
    });

    const inFlight = get(port).catch((err: unknown) => err);
    await new Promise((r) => setTimeout(r, 20));

    await expect(shutdown('test')).resolves.toBe('timeout');
    await expect(inFlight).resolves.toBeInstanceOf(Error);
  });

  it('is idempotent: repeated signals share one shutdown', async () => {
    const { server: s } = await startSlowServer(0);
    const cleanup = vi.fn(() => Promise.resolve());
    const shutdown = createShutdown({
      server: s,
      lifecycle: createLifecycle(),
      logger: testLogger,
      timeoutMs: 1_000,
      cleanupTasks: [cleanup],
    });

    const [a, b] = await Promise.all([shutdown('SIGTERM'), shutdown('SIGINT')]);

    expect(a).toBe('clean');
    expect(b).toBe('clean');
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('rejects when a cleanup task fails, so the process exits non-zero', async () => {
    const { server: s } = await startSlowServer(0);
    const shutdown = createShutdown({
      server: s,
      lifecycle: createLifecycle(),
      logger: testLogger,
      timeoutMs: 1_000,
      cleanupTasks: [() => Promise.reject(new Error('redis quit failed'))],
    });
    await expect(shutdown('SIGTERM')).rejects.toThrow('redis quit failed');
  });
});
