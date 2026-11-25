export type IsolationLevel = 'ReadCommitted' | 'RepeatableRead' | 'Serializable';

export interface TransactionOptions {
  isolationLevel?: IsolationLevel;
  /** Max time (ms) the transaction may run. */
  timeoutMs?: number;
  /** Max time (ms) to wait for a pooled connection before starting. */
  maxWaitMs?: number;
  /**
   * Start over when the database picks this transaction as a deadlock victim
   * (up to twice), instead of showing the user a conflict. Only for work that
   * runs entirely on the database and reads again whatever it decides on:
   * nothing outside may be called inside it. Ignored in a nested call (the
   * outermost transaction is the one that was rolled back).
   */
  retryDeadlocks?: boolean;
}

/**
 * Transactions that move money or a loan: locks in a fixed order, safe to start
 * over, and given time to see a deadlock or a lock refusal. SQL Server looks for
 * deadlocks every five seconds and a lending lock waits up to ten, while the
 * default limit of five seconds would end the transaction first, with an error
 * that cannot be told apart from a failure.
 */
export const RETRY_DEADLOCKS: TransactionOptions = {
  retryDeadlocks: true,
  timeoutMs: 25_000,
  maxWaitMs: 10_000,
};

/**
 * Unit of work. Every repository call made inside `run` joins the same database
 * transaction; if `work` throws, all changes roll back. Nested calls reuse the
 * outer transaction.
 */
export interface TransactionManager {
  run<T>(work: () => Promise<T>, options?: TransactionOptions): Promise<T>;
  /**
   * Runs `work` once the surrounding transaction has committed (at once when
   * there is none). A rolled-back transaction drops it. For side effects that
   * must not happen for a change that did not happen: an SMS receipt, a
   * notification. Failures are logged, never thrown into the caller.
   */
  afterCommit(work: () => void | Promise<void>): void;
}

export const TRANSACTION_MANAGER = Symbol('TransactionManager');
