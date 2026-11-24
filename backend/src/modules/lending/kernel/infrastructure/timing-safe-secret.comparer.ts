import { createHash, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { SecretComparer } from '../application/ports/secret-comparer.port.js';

/**
 * Constant-time equality for secrets and signatures. Both operands are hashed
 * to a fixed 32 bytes first, so the comparison cannot leak the length either.
 * Empty or missing values never match, including against each other.
 */
export function secretsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const left = createHash('sha256').update(String(a), 'utf8').digest();
  const right = createHash('sha256').update(String(b), 'utf8').digest();
  return timingSafeEqual(left, right);
}

@Injectable()
export class TimingSafeSecretComparer implements SecretComparer {
  matches(a: string | null | undefined, b: string | null | undefined): boolean {
    return secretsMatch(a, b);
  }
}
