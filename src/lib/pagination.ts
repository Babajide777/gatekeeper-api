import { z } from 'zod';
import { AppError } from './errors.js';

/**
 * Keyset ("cursor") pagination over (createdAt DESC, id DESC).
 *
 * Unlike OFFSET, a cursor points at the last row seen, so a page is an index
 * seek however deep the client goes, and rows inserted meanwhile don't shift
 * pages and cause duplicates or gaps. The id breaks ties between rows created
 * in the same millisecond.
 *
 * The cursor is opaque to clients (base64url JSON) so its format can change
 * without breaking them.
 */
export interface CursorPosition {
  createdAt: Date;
  id: string;
}

const cursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);

export function encodeCursor({ createdAt, id }: CursorPosition): string {
  return Buffer.from(JSON.stringify([createdAt.toISOString(), id])).toString('base64url');
}

export function decodeCursor(cursor: string): CursorPosition {
  try {
    const parsed = cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString()));
    return { createdAt: new Date(parsed[0]), id: parsed[1] };
  } catch {
    throw new AppError(400, 'INVALID_CURSOR', 'The pagination cursor is invalid');
  }
}

/** Query parameters shared by every paginated endpoint. */
export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20).meta({
    description: 'Page size, 1–100',
  }),
  cursor: z.string().max(200).optional().meta({
    description: '`meta.nextCursor` from the previous page. Omit for the first page.',
  }),
});

export interface PageMeta {
  limit: number;
  /** Pass as `cursor` to get the next page; null on the last page. */
  nextCursor: string | null;
}

/**
 * Given `limit + 1` rows, returns the page and its meta. Fetching one extra row
 * tells us whether another page exists without a COUNT query.
 */
export function toPage<T extends CursorPosition>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  const meta: PageMeta = {
    limit,
    nextCursor: hasMore && last ? encodeCursor(last) : null,
  };
  return { items, meta };
}
