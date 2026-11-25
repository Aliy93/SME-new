import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { takeChanges } from '#core/application/audit-changes.js';
import type { AuditEntry, AuditLogger } from '#core/application/ports/audit-logger.port.js';
import {
  REQUEST_CONTEXT,
  type RequestContextAccessor,
} from '#core/application/ports/request-context.port.js';
import type { AuditCategory } from '#core/domain/audit-record.js';
import { AUDIT_FALLBACK, type AuditFallback, type KeptAuditRecord } from './audit-fallback.port.js';
import { AUDIT_RECORD_REPOSITORY, type AuditRecordRepository } from './audit-record.repository.js';

/** Column sizes (audit_logs): a value that is too long is cut, never a reason to refuse the record. */
const SIZES = {
  actorId: 64,
  actorUsername: 64,
  action: 96,
  resourceType: 64,
  resourceId: 128,
  errorCode: 64,
  ipAddress: 64,
  userAgent: 512,
  correlationId: 64,
} as const;

function fitted(record: KeptAuditRecord): KeptAuditRecord {
  const out = { ...record };
  for (const [field, size] of Object.entries(SIZES) as Array<[keyof typeof SIZES, number]>) {
    const value = out[field];
    if (value && value.length > size) out[field] = value.slice(0, size);
  }
  return out;
}

/** The record as it was, and when it reached the trail. */
const late = (record: KeptAuditRecord): KeptAuditRecord => ({
  ...record,
  metadata: { ...record.metadata, writtenLateAt: new Date().toISOString() },
});

/** Categories whose records carry the field-level changes of their request. */
const CHANGE_CATEGORIES: ReadonlySet<AuditCategory> = new Set([
  'DATA_CHANGE',
  'SECURITY',
  'FINANCIAL',
]);

/**
 * Central AuditLogger. Enriches entries with the correlation id, client IP and
 * user agent from the request context and persists them asynchronously.
 * Failures are never propagated (auditing must not break business flows) and
 * lose nothing: a record the database refuses is kept on disk and written to
 * the trail, with its own id and time, as soon as the database takes it.
 *
 * Field-level changes collected by the repositories during the request (previous
 * and new values) are attached to the request's change record as
 * `metadata.changes`, and so are sealed into the hash chain with it. A failed
 * change discards them: nothing was written.
 */
@Injectable()
export class AuditService implements AuditLogger {
  private readonly logger = new Logger('Audit');

  private replaying: Promise<void> | null = null;

  constructor(
    @Inject(AUDIT_RECORD_REPOSITORY) private readonly repository: AuditRecordRepository,
    @Inject(REQUEST_CONTEXT) private readonly context: RequestContextAccessor,
    @Inject(AUDIT_FALLBACK) private readonly fallback: AuditFallback,
  ) {}

  async record(entry: AuditEntry): Promise<void> {
    const ctx = this.context.current();
    let metadata = entry.metadata;
    if (CHANGE_CATEGORIES.has(entry.category)) {
      const changes = takeChanges(ctx);
      if (changes.length && entry.outcome === 'SUCCESS' && !metadata?.['changes']) {
        metadata = { ...metadata, changes };
      }
    }
    const record = fitted({
      ...entry,
      id: randomUUID(),
      metadata,
      occurredAt: new Date(),
      ipAddress: entry.ipAddress ?? ctx?.ipAddress ?? null,
      userAgent: entry.userAgent ?? ctx?.userAgent ?? null,
      correlationId: entry.correlationId ?? ctx?.correlationId ?? null,
    });
    try {
      await this.repository.append(record);
    } catch (error) {
      await this.keep(record, error);
      return;
    }
    if (this.fallback.mayHavePending) void this.replay();
  }

  /** Writes the kept records to the trail; safe to call at any time. */
  replay(): Promise<void> {
    this.replaying ??= this.replayKept().finally(() => {
      this.replaying = null;
    });
    return this.replaying;
  }

  private async keep(record: KeptAuditRecord, cause: unknown): Promise<void> {
    const about = { auditId: record.id, action: record.action, correlationId: record.correlationId };
    try {
      await this.fallback.keep(record);
      this.logger.error({ err: cause, ...about }, 'Audit record kept on disk: the database did not take it');
    } catch (error) {
      this.logger.fatal({ err: error, cause, ...about }, 'Audit record LOST: neither the database nor the disk took it');
    }
  }

  private async replayKept(): Promise<void> {
    try {
      const { written, waiting, rejected } = await this.fallback.replay((record) =>
        this.repository.appendLate(late(record)),
      );
      if (written) this.logger.warn({ written, waiting }, 'Kept audit records were written to the trail');
      if (rejected) this.logger.error({ rejected }, 'Kept audit records had been altered and were set aside');
    } catch (error) {
      this.logger.error({ err: error }, 'Kept audit records could not be replayed');
    }
  }
}
