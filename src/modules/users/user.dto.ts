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
