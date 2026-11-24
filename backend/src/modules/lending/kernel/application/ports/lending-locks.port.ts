/**
 * Exclusive locks held by the surrounding transaction (see domain/locks.ts for
 * the names and the lock order). Must be called inside TransactionManager.run.
 * A refusal (timeout, deadlock victim) throws: the caller must fail rather than
 * carry on unserialised.
 */
export interface LendingLocks {
  acquire(resource: string, timeoutMs?: number): Promise<void>;
}

export const LENDING_LOCKS = Symbol('LendingLocks');
