import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';

/**
 * The only user fields that may leave the API. Selecting them at query time,
 * rather than stripping fields afterwards, means a sensitive column such as
 * password_hash can never leak through a forgotten `delete`.
 */
export const publicUserSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  emailVerifiedAt: true,
  createdAt: true,
} as const satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;

/**
 * The JSON shape of a PublicUser on the wire, for the API docs. Tests parse
 * real responses with it, so the docs can't silently drift from the API.
 */
export const publicUserSchema = z
  .object({
    id: z.uuid().meta({ examples: ['01a27103-c876-757e-a992-02f4c1e8b7d3'] }),
    email: z.email().meta({ examples: ['ada@example.com'] }),
    name: z.string().meta({ examples: ['Ada Lovelace'] }),
    role: z.enum(['USER', 'ADMIN']),
    emailVerifiedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .strict()
  .meta({ id: 'User' });
