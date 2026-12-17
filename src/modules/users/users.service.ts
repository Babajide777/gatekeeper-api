import type { Config } from '../../config/env.js';
import type { Cache } from '../../lib/cache.js';
import { decodeCursor, toPage, type PageMeta } from '../../lib/pagination.js';
import type { PrismaClient } from '../../lib/prisma.js';
import { publicUserSelect, type PublicUser } from './user.dto.js';

/** Cache namespace for anything derived from the users table. */
export const USERS_CACHE = 'users';

export interface UsersServiceDeps {
  prisma: PrismaClient;
  cache: Cache;
  config: Config;
}

export interface UserPage {
  users: PublicUser[];
  meta: PageMeta;
}

/** A user as it comes back from the cache: JSON, so dates are ISO strings. */
interface CachedPublicUser extends Omit<PublicUser, 'createdAt' | 'emailVerifiedAt'> {
  createdAt: string;
  emailVerifiedAt: string | null;
}

/** A cached page. Serialised to the same JSON as a fresh one. */
interface CachedUserPage {
  users: CachedPublicUser[];
  meta: PageMeta;
}

export function createUsersService({ prisma, cache, config }: UsersServiceDeps) {
  return {
    /**
     * Newest users first, one page at a time. Cache-aside: serve the page from
     * Redis if present, otherwise read Postgres and store the result. Any
     * change to users invalidates the whole namespace (see invalidate below).
     */
    async list(input: { limit: number; cursor?: string | undefined }) {
      const key = `list:${input.limit}:${input.cursor ?? 'first'}`;

      const cached = await cache.get<CachedUserPage>(USERS_CACHE, key);
      if (cached) return { page: cached, cacheHit: true };

      const after = input.cursor ? decodeCursor(input.cursor) : undefined;
      const rows = await prisma.user.findMany({
        select: publicUserSelect,
        where: after && {
          OR: [
            { createdAt: { lt: after.createdAt } },
            { createdAt: after.createdAt, id: { lt: after.id } },
          ],
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: input.limit + 1,
      });

      const { items, meta } = toPage(rows, input.limit);
      const page: UserPage = { users: items, meta };
      await cache.set(USERS_CACHE, key, page, config.cache.usersTtlSeconds);
      return { page, cacheHit: false };
    },

    /** Call after any change to users that a listing would show. */
    invalidate(): Promise<void> {
      return cache.invalidate(USERS_CACHE);
    },
  };
}

export type UsersService = ReturnType<typeof createUsersService>;
