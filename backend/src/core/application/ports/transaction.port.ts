export type IsolationLevel = 'ReadCommitted' | 'RepeatableRead' | 'Serializable';

export interface TransactionOptions {
  isolationLevel?: IsolationLevel;
  /** Max time (ms) the transaction may run. */
  timeoutMs?: number;
  /** Max time (ms) to wait for a pooled connection before starting. */
  maxWaitMs?: number;
}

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
