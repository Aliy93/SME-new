import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import bcrypt from 'bcryptjs';
import type { PasswordHasher } from '#core/application/ports/password-hasher.port.js';

/** OWASP-recommended Argon2id parameters (19 MiB, t=2, p=1). */
const OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** A bcrypt hash ($2a$ / $2b$ / $2y$), as accounts migrated from an older product carry. */
const isBcrypt = (hash: string): boolean => /^\$2[aby]\$\d{2}\$/.test(hash);

/**
 * Argon2id for every new hash. A bcrypt hash is still verified, so accounts
 * moved from a product that used bcrypt keep their password; `needsRehash`
 * reports it as outdated and the sign-in flow replaces it with Argon2id at the
 * next successful sign-in.
 */
@Injectable()
export class Argon2PasswordHasher implements PasswordHasher {
  hash(plain: string): Promise<string> {
    return argon2.hash(plain, OPTIONS);
  }

  async verify(hash: string, plain: string): Promise<boolean> {
    try {
      if (isBcrypt(hash)) return await bcrypt.compare(plain, hash);
      return await argon2.verify(hash, plain);
    } catch {
      return false;
    }
  }

  needsRehash(hash: string): boolean {
    if (isBcrypt(hash)) return true;
    return argon2.needsRehash(hash, OPTIONS);
  }
}
