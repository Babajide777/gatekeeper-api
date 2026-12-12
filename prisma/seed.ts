/**
 * Seeds the first admin account. Safe to run any number of times.
 *
 * Usage:  ADMIN_EMAIL=... ADMIN_PASSWORD=... npx prisma db seed
 *
 * The password comes from the environment and is never written to the repo.
 * If the admin already exists, the seed makes sure it has the ADMIN role and is
 * verified, but never overwrites its password: re-running a seed must not
 * silently reset credentials someone has since changed.
 */
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { loadConfig } from '../src/config/env.js';
import { normalizeEmail } from '../src/lib/email.js';
import { createLogger } from '../src/lib/logger.js';
import { hashPassword } from '../src/lib/password.js';
import { createPrisma, type PrismaClient } from '../src/lib/prisma.js';

const seedEnvSchema = z.object({
  ADMIN_EMAIL: z.email(),
  ADMIN_PASSWORD: z.string().min(12, 'must be at least 12 characters'),
  ADMIN_NAME: z.string().min(1).max(100).default('Administrator'),
});

export interface SeedAdminInput {
  email: string;
  password: string;
  name: string;
}

export type SeedAdminResult = 'created' | 'updated';

export async function seedAdmin(
  prisma: PrismaClient,
  input: SeedAdminInput,
): Promise<SeedAdminResult> {
  const email = normalizeEmail(input.email);
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, emailVerifiedAt: true },
  });

  if (existing) {
    await prisma.user.update({
      where: { id: existing.id },
      data: { role: 'ADMIN', emailVerifiedAt: existing.emailVerifiedAt ?? new Date() },
    });
    return 'updated';
  }

  await prisma.user.create({
    data: {
      email,
      name: input.name,
      passwordHash: await hashPassword(input.password),
      role: 'ADMIN',
      emailVerifiedAt: new Date(),
    },
  });
  return 'created';
}

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const logger = createLogger(config);

  const parsed = seedEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid seed environment:\n${z.prettifyError(parsed.error)}`);
  }

  const prisma = createPrisma(config, logger);
  try {
    const result = await seedAdmin(prisma, {
      email: parsed.data.ADMIN_EMAIL,
      password: parsed.data.ADMIN_PASSWORD,
      name: parsed.data.ADMIN_NAME,
    });
    logger.info({ email: normalizeEmail(parsed.data.ADMIN_EMAIL), result }, 'Admin seeded');
  } finally {
    await prisma.$disconnect();
  }
}

// Run only when executed directly, not when imported by tests.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
