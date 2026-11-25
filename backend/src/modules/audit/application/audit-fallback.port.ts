import type { AuditRecord } from '#core/domain/audit-record.js';

export type KeptAuditRecord = AuditRecord & { id: string };

/**
 * Where audit records go when the database refuses them. They are written to
 * the trail later with their original id and time: the hash chain is extended,
 * never rewritten.
 */
export interface AuditFallback {
  /** Whether anything may be waiting (cheap; asked after every audit write). */
  readonly mayHavePending: boolean;
  keep(record: KeptAuditRecord): Promise<void>;
  /**
   * Hands every kept record to `write` and drops the ones it accepts. A record
   * `write` refuses stays; one that was altered on disk is set aside, not written.
   */
  replay(
    write: (record: KeptAuditRecord) => Promise<void>,
  ): Promise<{ written: number; waiting: number; rejected: number }>;
}

export const AUDIT_FALLBACK = Symbol('AuditFallback');
