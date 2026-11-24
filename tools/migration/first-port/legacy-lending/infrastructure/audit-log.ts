import type { AuditEntry } from '#core/application/ports/audit-logger.port.js';
import type { AuditCategory } from '#core/domain/audit-record.js';
import { afterCommit } from './db.js';
import type { TxClient } from './db-lock.js';
import { uuid } from './jwt.js';

/**
 * Lending audit entries, written to the AppCore audit trail.
 *
 * The lending services describe what happened in their own terms (actor,
 * action, entity, details). This adapter turns each entry into an AppCore audit
 * record, so lending events sit in the same tamper-evident chain as sign-ins
 * and role changes, and show on the Audit page.
 */

export interface AuditLogInput {
  actorId: string;
  actorName?: string | null;
  actorType?: 'ADMIN' | 'BORROWER' | 'SYSTEM' | 'EXTERNAL';
  action: string;
  entity?: string;
  entityId?: string;
  details?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
  correlationId?: string;
}

const REDACTED = '***REDACTED***';
const SENSITIVE_KEYS = [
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
];

function truncate(value: string, maxLen = 8000) {
  if (value.length <= maxLen) return value;
  return `${value.slice(0, maxLen)}…(truncated, len=${value.length})`;
}

/** Recursively strips credentials so tokens never land in the audit table. */
export function sanitizeDetails(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[max depth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return truncate(value, 2000);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => sanitizeDetails(v, depth + 1));

  if (typeof value === 'object') {
    const anyVal = value as Record<string, unknown> & { toFixed?: unknown };
    // Prisma Decimal: keep the exact decimal string, never a float.
    if (
      typeof anyVal.toFixed === 'function' &&
      typeof (anyVal as { d?: unknown }).d !== 'undefined'
    ) {
      return (value as { toString(): string }).toString();
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(anyVal)) {
      out[k] = SENSITIVE_KEYS.includes(k.toLowerCase()) ? REDACTED : sanitizeDetails(v, depth + 1);
    }
    return out;
  }

  return '[unserializable]';
}

export function newCorrelationId() {
  return uuid();
}

// ── Sink ────────────────────────────────────────────────────────────────────

type AuditSink = (entry: AuditEntry) => Promise<void>;

let sink: AuditSink | null = null;

/** Bound by the lending module to AppCore's AuditLogger. */
export function bindAuditSink(next: AuditSink | null): void {
  sink = next;
}

const FINANCIAL =
  /REPAY|DISBURS|CAPITAL|WRITE_?OFF|REFUND|TAX_REMIT|PAYMENT|JOURNAL|ACCRU|REVERS|LOAN_/;
const FAILED = /FAILED|REFUSED|DENIED|REJECTED_CALLBACK/;

function categoryOf(input: AuditLogInput): AuditCategory {
  if (FINANCIAL.test(input.action)) return 'FINANCIAL';
  if (input.actorType === 'SYSTEM') return 'SYSTEM';
  if (/SESSION|LOGIN|REGISTERED|CONNECT/.test(input.action)) return 'AUTHENTICATION';
  return 'DATA_CHANGE';
}

function clip(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined || value === '') return null;
  return value.length > max ? value.slice(0, max) : value;
}

/** The AppCore audit record for a lending entry. Exported for tests. */
export function toAuditEntry(input: AuditLogInput): AuditEntry {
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
    ...(input.correlationId ? { correlationId: clip(input.correlationId, 64) } : {}),
  };
}

async function write(input: AuditLogInput): Promise<void> {
  if (!sink) return;
  try {
    await sink(toAuditEntry(input));
  } catch (error) {
    console.error('[audit] failed to write audit log', {
      action: input.action,
      entity: input.entity,
      error,
    });
  }
}

/** Audit writes must never break the operation being audited. */
export async function createAuditLog(input: AuditLogInput) {
  await write(input);
}

/**
 * Records an audit entry for a change made inside a business transaction.
 *
 * The entry reaches the audit trail only when that transaction commits: a
 * rolled-back repayment leaves no "repayment applied" record behind. (The
 * first SME system logged through a separate connection from inside the
 * transaction, so a rollback still left the audit trail saying the money had
 * been applied.) The AppCore trail is a hash chain sealed by its own writer,
 * so the row is appended right after the commit rather than inside it.
 */
export async function createAuditLogInTx(_tx: TxClient, input: AuditLogInput) {
  afterCommit(() => write(input));
  await Promise.resolve();
}
