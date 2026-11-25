import { setTimeout as pause } from 'node:timers/promises';
import { isPrismaKnownError } from './prisma-errors.js';

/** A lock SQL Server refused because it picked this transaction as the deadlock victim. */
export class DeadlockVictimError extends Error {
  constructor(resource: string) {
    super(`Deadlock victim while waiting for ${resource}`);
    this.name = 'DeadlockVictimError';
  }
}

const MAX_ATTEMPTS = 3;

/**
 * Whether SQL Server rolled the transaction back to break a deadlock (error
 * 1205). Prisma reports it as P2034, or as P2010 for a raw query; either may
 * have been wrapped on its way up.
 */
export function isDeadlock(error: unknown): boolean {
  for (let e = error, depth = 0; e instanceof Error && depth < 6; e = e.cause, depth += 1) {
    if (e instanceof DeadlockVictimError) return true;
    if (!isPrismaKnownError(e)) continue;
    if (e.code === 'P2034') return true;
    if (e.code === 'P2010' && driverKind(e.meta) === 'TransactionWriteConflict') return true;
    if (e.code === 'P2010' && /\b1205\b|deadlock/i.test(e.message)) return true;
  }
  return false;
}

/** What the SQL Server driver adapter made of a raw query's error. */
function driverKind(meta: Record<string, unknown> | undefined): unknown {
  const adapter = meta?.['driverAdapterError'] as { cause?: { kind?: unknown } } | undefined;
  return adapter?.cause?.kind;
}

/**
 * Runs `work`, again up to twice when it was a deadlock victim: everything it
 * did was rolled back, so the other transaction has finished and this one can
 * start over. Only for work that reads what it decides on again and calls
 * nothing outside the database.
 */
export async function withDeadlockRetry<T>(
  work: () => Promise<T>,
  onRetry: (attempt: number) => void = () => undefined,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isDeadlock(error)) throw error;
      onRetry(attempt);
      // Not at the same moment as the transaction it met.
      await pause(10 + Math.random() * 60 * attempt);
    }
  }
}
