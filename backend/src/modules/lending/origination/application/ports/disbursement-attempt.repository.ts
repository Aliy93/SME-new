import type { Cents } from '#modules/lending/domain/money.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';

export interface DisbursementAttemptRecord {
  id: string;
  loanId: string;
  attemptNo: number;
  status: string;
  requestId: string;
  creditAccount: string;
  amount: Cents;
  providerCode: string;
  cbsReference: string | null;
  httpStatus: number | null;
  responseBody: string | null;
  errorMessage: string | null;
  createdAt: Date;
  completedAt: Date | null;
}

export interface AttemptOutcome {
  reference?: string | null;
  httpStatus?: number | null;
  responseBody?: string | null;
  errorMessage?: string | null;
  note?: string | null;
}

export interface DisbursementQueueRow extends DisbursementAttemptRecord {
  loan: {
    id: string;
    loanNumber: string;
    status: string;
    maturityDate: Date | null;
    borrower: { fullName: string | null; phoneNumber: string };
    provider: { name: string; fundingAccountNo: string | null };
  };
}

/**
 * Disbursement attempts: one per instruction to core banking. Claimed
 * PENDING → SENT before the call, so two workers never send a loan twice.
 */
export interface DisbursementAttemptRepository {
  create(attempt: {
    loanId: string;
    attemptNo: number;
    requestId: string;
    creditAccount: string;
    amount: Cents;
    providerCode: string;
  }): Promise<DisbursementAttemptRecord>;
  find(id: string): Promise<DisbursementAttemptRecord | null>;
  latestPending(loanId: string): Promise<DisbursementAttemptRecord | null>;
  /** The payout the bank confirmed, if there is one. */
  confirmed(loanId: string): Promise<DisbursementAttemptRecord | null>;
  /** The bank returned a confirmed payout. */
  markReversed(id: string, input: { reference: string; note: string; resolvedById: string | null }): Promise<void>;
  /** PENDING → SENT; false when another worker claimed it. */
  claim(id: string): Promise<boolean>;
  /** Final outcome (SUCCEEDED or FAILED), with what core banking said. */
  complete(
    id: string,
    status: 'SUCCEEDED' | 'FAILED',
    outcome: AttemptOutcome,
    resolvedById: string | null,
  ): Promise<void>;
  /** The outcome is not known (timeout, 5xx, a booking failure after the bank paid). */
  markUnknown(id: string, outcome: AttemptOutcome): Promise<void>;
  /**
   * Core banking refused the payout or gave no clear answer, and the loan was
   * booked anyway: reconciliation decides whether the money arrived.
   */
  markUnconfirmed(id: string, outcome: AttemptOutcome): Promise<void>;
  /** SENT attempts older than `before` were interrupted mid-call: UNKNOWN. Returns how many. */
  staleSentToUnknown(before: Date, message: string): Promise<number>;
  /** SENT attempts older than `before` (interrupted mid-call), oldest first. */
  staleSent(before: Date, limit: number): Promise<DisbursementAttemptRecord[]>;
  /** Loans with a queued attempt, oldest first. */
  queuedLoanIds(limit: number): Promise<string[]>;
  page(
    filter: StaffScope & { status?: string },
    page: number,
    pageSize: number,
  ): Promise<{ rows: DisbursementQueueRow[]; total: number; counts: Record<string, number> }>;
}

export const DISBURSEMENT_ATTEMPTS = Symbol('DisbursementAttemptRepository');
