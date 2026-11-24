import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AUDIT_LOGGER,
  type AuditEntry,
  type AuditLogger,
} from '#core/application/ports/audit-logger.port.js';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import type { AuditCategory } from '#core/domain/audit-record.js';

/**
 * A lending event in its own terms (actor, action, entity, details), written
 * to AppCore's tamper-evident audit trail next to sign-ins and role changes.
 */
export interface LendingAuditInput {
  actorId: string;
  actorName?: string | null;
  actorType?: 'ADMIN' | 'BORROWER' | 'SYSTEM' | 'EXTERNAL';
  action: string;
  entity?: string;
  entityId?: string;
  details?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
}

const REDACTED = '***REDACTED***';
const SENSITIVE_KEYS = new Set([
  'password',
  'newpassword',
  'currentpassword',
  'confirmpassword',
  'token',
  'superapptoken',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'signature',
  'key',
  'secret',
  'cookie',
]);

function truncate(value: string, maxLen: number) {
  return value.length <= maxLen ? value : `${value.slice(0, maxLen)}…(truncated, len=${value.length})`;
}

/** Recursively strips credentials so tokens never land in the audit trail. */
export function sanitizeDetails(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[max depth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return truncate(value, 2000);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => sanitizeDetails(v, depth + 1));
  if (typeof value === 'object') {
    const record = value as Record<string, unknown> & { toFixed?: unknown; d?: unknown };
    // A decimal: keep the exact decimal string, never a float.
    if (typeof record.toFixed === 'function' && record.d !== undefined) {
      return (value as { toString(): string }).toString();
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(record)) {
      out[k] = SENSITIVE_KEYS.has(k.toLowerCase()) ? REDACTED : sanitizeDetails(v, depth + 1);
    }
    return out;
  }
  return '[unserializable]';
}

const FINANCIAL = /REPAY|DISBURS|CAPITAL|WRITE_?OFF|REFUND|TAX_REMIT|PAYMENT|JOURNAL|ACCRU|REVERS|LOAN_/;
const FAILED = /FAILED|REFUSED|DENIED|REJECTED_CALLBACK/;

function categoryOf(input: LendingAuditInput): AuditCategory {
  if (FINANCIAL.test(input.action)) return 'FINANCIAL';
  if (input.actorType === 'SYSTEM') return 'SYSTEM';
  if (/SESSION|LOGIN|REGISTERED|CONNECT/.test(input.action)) return 'AUTHENTICATION';
  return 'DATA_CHANGE';
}

function clip(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined || value === '') return null;
  return value.length > max ? value.slice(0, max) : value;
}

/** The AppCore audit entry for a lending event. */
export function toAuditEntry(input: LendingAuditInput): AuditEntry {
  const details = input.details === undefined ? undefined : sanitizeDetails(input.details);
  const metadata: Record<string, unknown> = { actorType: input.actorType ?? 'ADMIN' };
  if (details !== undefined && details !== null) {
    if (typeof details === 'object' && !Array.isArray(details)) Object.assign(metadata, details);
    else metadata['details'] = details;
  }
  return {
    actorId: clip(input.actorId || 'SYSTEM', 64),
    actorUsername: clip(input.actorName ?? null, 64),
    action: clip(input.action, 96) ?? 'UNKNOWN',
    category: categoryOf(input),
    resourceType: clip(input.entity ?? null, 64),
    resourceId: clip(input.entityId ?? null, 128),
    outcome: FAILED.test(input.action) ? 'FAILURE' : 'SUCCESS',
    errorCode: null,
    metadata,
    ...(input.ipAddress ? { ipAddress: clip(input.ipAddress, 64) } : {}),
    ...(input.userAgent ? { userAgent: clip(input.userAgent, 512) } : {}),
  };
}

/** The actor fields of an audit entry for a staff member. */
export function staffActor(principal: Principal): Pick<LendingAuditInput, 'actorId' | 'actorName' | 'actorType'> {
  return { actorId: principal.userId, actorName: principal.username, actorType: 'ADMIN' };
}

/**
 * Lending audit entries. `record` writes at once; `recordOnCommit` writes
 * only when the surrounding transaction commits, so a rolled-back repayment
 * leaves no "repayment applied" entry behind. Never throws into the caller.
 */
@Injectable()
export class LendingAuditTrail {
  private readonly logger = new Logger('LendingAudit');

  constructor(
    @Inject(AUDIT_LOGGER) private readonly audit: AuditLogger,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
  ) {}

  async record(input: LendingAuditInput): Promise<void> {
    try {
      await this.audit.record(toAuditEntry(input));
    } catch (error) {
      this.logger.error({ err: error, action: input.action }, 'Lending audit entry not written');
    }
  }

  recordOnCommit(input: LendingAuditInput): void {
    this.tx.afterCommit(() => this.record(input));
  }
}
