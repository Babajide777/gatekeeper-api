import { createPrisma, type PrismaClient } from '../../src/lib/prisma.js';
import { testConfig, testLogger } from './app.js';

export function createTestPrisma(): PrismaClient {
  return createPrisma(testConfig, testLogger);
}

/** Empties every application table, so each test starts from a clean slate. */
export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "one_time_tokens", "sessions", "users" RESTART IDENTITY CASCADE',
  );
}
