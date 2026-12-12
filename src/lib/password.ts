import argon2 from 'argon2';

/**
 * argon2id, with the OWASP Password Storage Cheat Sheet's baseline parameters:
 * 19 MiB of memory, 2 iterations, 1 degree of parallelism. The salt and the
 * parameters are encoded into the PHC string the hash returns, so they can be
 * raised later without breaking existing hashes (see `needsRehash`).
 */
const HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, HASH_OPTIONS);
}

/** Returns false (never throws) for a wrong password or a malformed hash. */
export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

/** True when a stored hash was made with weaker parameters than current policy. */
export function needsRehash(hash: string): boolean {
  return argon2.needsRehash(hash, HASH_OPTIONS);
}
