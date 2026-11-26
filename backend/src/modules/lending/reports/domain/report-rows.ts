import { dayToIso, type Day } from '#modules/lending/domain/business-date.js';
import type { Cents } from '#modules/lending/domain/money.js';
import { classifyNbe, type NbeClass } from '#modules/lending/domain/report-helpers.js';
import { loanStanding, type LoanStanding } from './book-figures.js';

/** Rows of the loan and disbursement reports, from the records the query port reads. */

// ── Loans ───────────────────────────────────────────────────────────────────

/** One paid-out loan as stored: balances current to its last accrual. */
export interface LoanReportRecord {
  id: string;
  loanNumber: string;
  status: string;
  providerId: string;
  providerName: string;
  nplThresholdDays: number;
  productName: string;
  borrowerId: string;
  borrowerName: string | null;
  borrowerPhone: string;
  account: string;
  disbursementDay: Day | null;
  maturityDay: Day | null;
  principalAmount: Cents;
  principal: Cents;
  interest: Cents;
  fee: Cents;
  penalty: Cents;
  tax: Cents;
  credit: Cents;
  daysPastDue: number;
  interestAccrued: Cents;
  feeCharged: Cents;
  penaltyAccrued: Cents;
  principalPaid: Cents;
  writtenOff: Cents;
  accruedThroughDay: Day | null;
}

export interface LoanReportRow {
  loanId: string;
  loanNumber: string;
  status: string;
  standing: LoanStanding | null;
  /** The National Bank class of an active loan; null once it is closed. */
  classification: NbeClass | null;
  providerId: string;
  provider: string;
  product: string;
  borrowerId: string;
  borrowerName: string | null;
  borrowerPhone: string;
  account: string;
  disbursementDate: string | null;
  maturityDate: string | null;
  principalAmount: Cents;
  principal: Cents;
  interest: Cents;
  fee: Cents;
  penalty: Cents;
  tax: Cents;
  totalOutstanding: Cents;
  /** Money received beyond what was owed, held until it is refunded. */
  overpayment: Cents;
  daysPastDue: number;
  interestAccrued: Cents;
  feeCharged: Cents;
  penaltyAccrued: Cents;
  principalPaid: Cents;
  writtenOff: Cents;
  accruedThrough: string | null;
}

const isoOrNull = (day: Day | null) => (day === null ? null : dayToIso(day));

/**
 * One loan of the loan report. A closed loan owes nothing, so its outstanding
 * columns are zero whatever is left in a stored balance, and a list of loans
 * never adds up a phantom balance.
 */
export function loanReportRow(r: LoanReportRecord): LoanReportRow {
  const active = r.status === 'ACTIVE';
  const owed = (cents: Cents) => (active ? cents : 0);
  const parts = {
    principal: owed(r.principal),
    interest: owed(r.interest),
    fee: owed(r.fee),
    penalty: owed(r.penalty),
    tax: owed(r.tax),
  };
  return {
    loanId: r.id,
    loanNumber: r.loanNumber,
    status: r.status,
    standing: loanStanding(r.status, r.daysPastDue, r.nplThresholdDays),
    classification: active ? classifyNbe(r.daysPastDue) : null,
    providerId: r.providerId,
    provider: r.providerName,
    product: r.productName,
    borrowerId: r.borrowerId,
    borrowerName: r.borrowerName,
    borrowerPhone: r.borrowerPhone,
    account: r.account,
    disbursementDate: isoOrNull(r.disbursementDay),
    maturityDate: isoOrNull(r.maturityDay),
    principalAmount: r.principalAmount,
    ...parts,
    totalOutstanding: parts.principal + parts.interest + parts.fee + parts.penalty + parts.tax,
    overpayment: r.credit,
    daysPastDue: active ? r.daysPastDue : 0,
    interestAccrued: r.interestAccrued,
    feeCharged: r.feeCharged,
    penaltyAccrued: r.penaltyAccrued,
    principalPaid: r.principalPaid,
    writtenOff: r.writtenOff,
    accruedThrough: isoOrNull(r.accruedThroughDay),
  };
}

// ── Payouts ─────────────────────────────────────────────────────────────────

/** How the payout of a loan ended: paid out, failed, still waiting for the bank, or returned by it. */
export const PAYOUT_OUTCOMES = ['PAID_OUT', 'FAILED', 'AWAITING', 'RETURNED'] as const;
export type PayoutOutcome = (typeof PAYOUT_OUTCOMES)[number];

const OUTCOME_STATUSES: Record<PayoutOutcome, readonly string[]> = {
  PAID_OUT: ['ACTIVE', 'PAID_OFF', 'WRITTEN_OFF'],
  FAILED: ['DISBURSEMENT_FAILED'],
  AWAITING: ['PENDING_DISBURSEMENT'],
  RETURNED: ['REVERSED'],
};

export function isPayoutOutcome(value: string | null | undefined): value is PayoutOutcome {
  return (PAYOUT_OUTCOMES as readonly string[]).includes(value ?? '');
}

/** The loan statuses of an outcome. */
export function outcomeStatuses(outcome: PayoutOutcome): readonly string[] {
  return OUTCOME_STATUSES[outcome];
}

/** A loan's payout outcome, from where the loan stands. */
export function payoutOutcome(loanStatus: string): PayoutOutcome {
  return PAYOUT_OUTCOMES.find((o) => OUTCOME_STATUSES[o].includes(loanStatus)) ?? 'AWAITING';
}
