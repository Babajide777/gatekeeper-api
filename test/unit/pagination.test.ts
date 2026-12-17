import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decodeCursor,
  encodeCursor,
  paginationQuerySchema,
  toPage,
} from '../../src/lib/pagination.js';

const position = {
  createdAt: new Date('2026-12-17T14:00:00.123Z'),
  id: '01a2756a-3bbb-72b8-8bfe-e4b067a19408',
};

describe('cursors', () => {
  it('round-trip a position and look opaque to clients', () => {
    const cursor = encodeCursor(position);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(cursor)).toEqual(position);
  });

  it.each([
    ['garbage', 'not-a-cursor'],
    ['valid base64 of the wrong shape', Buffer.from('{"a":1}').toString('base64url')],
    [
      'a bad id',
      Buffer.from(JSON.stringify(['2026-12-17T14:00:00.000Z', 'x'])).toString('base64url'),
    ],
  ])('reject %s with 400 INVALID_CURSOR', (_label, cursor) => {
    expect(() => decodeCursor(cursor)).toThrow(
      expect.objectContaining({ statusCode: 400, code: 'INVALID_CURSOR' }),
    );
  });
});

describe('toPage', () => {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      id: randomUUID(),
      createdAt: new Date(2026, 0, 1, 0, 0, n - i),
    }));

  it('trims the extra row and returns a cursor to the last item when there is more', () => {
    const input = rows(4);
    const { items, meta } = toPage(input, 3);
    expect(items).toEqual(input.slice(0, 3));
    expect(meta.limit).toBe(3);
    expect(decodeCursor(meta.nextCursor!)).toEqual(input[2]);
  });

  it('returns a null cursor on the last page', () => {
    expect(toPage(rows(3), 3).meta.nextCursor).toBeNull();
    expect(toPage([], 3)).toEqual({ items: [], meta: { limit: 3, nextCursor: null } });
  });
});

describe('paginationQuerySchema', () => {
  it('defaults to 20 and coerces query strings', () => {
    expect(paginationQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(paginationQuerySchema.parse({ limit: '5' }).limit).toBe(5);
  });

  it.each(['0', '101', 'ten', '2.5'])('rejects limit=%s', (limit) => {
    expect(paginationQuerySchema.safeParse({ limit }).success).toBe(false);
  });
});
