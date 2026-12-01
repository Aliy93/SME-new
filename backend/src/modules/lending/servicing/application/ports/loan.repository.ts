import type { Day } from '#modules/lending/domain/business-date.js';
import type { LoanState } from '#modules/lending/domain/engine.js';
import type { Cents } from '#modules/lending/domain/money.js';
import type { LoanRecord, LoanStateExtras } from '#modules/lending/servicing/domain/loan.js';

export interface NewLoan {
  loanNumber: string;
  applicationId: string;
  borrowerId: string;
  providerId: string;
  productId: string;
  principal: Cents;
  terms: string;
  disbursementAccount: string;
  score: number | null;
}

/**
 * The loan book: loans, their installments and the balances the engine
 * computes. Writes join the ambient transaction; callers hold the loan lock.
 */
export interface LoanRepository {
  find(id: string): Promise<LoanRecord | null>;
  /** Several loans at once (any order); ids with no loan are left out. */
  findMany(ids: readonly string[]): Promise<LoanRecord[]>;
  /** A loan awaiting disbursement: nothing accrues and nothing is posted yet. */
  createPending(loan: NewLoan): Promise<LoanRecord>;
  createInstallments(loanId: string, installments: ReadonlyArray<{ number: number; dueDay: Day; principalDue: Cents }>): Promise<void>;
  /** Writes the balances and whichever installments changed. */
  saveState(loan: LoanRecord, before: LoanState | null, after: LoanState, extras?: LoanStateExtras): Promise<void>;
  setStatus(loanId: string, status: string, closedAt?: Date | null): Promise<void>;
  /** Moves the overpayment held on a loan (positive holds more, negative pays out). */
  adjustCredit(loanId: string, amount: Cents): Promise<void>;
  /** Moves the principal reserved against a provider's fund (positive reserves, negative releases). */
  adjustReservedFunds(providerId: string, amount: Cents): Promise<void>;
  /** Active loans not yet accrued to the day, in id order after the cursor. */
  dueForAccrual(toDay: Day, afterId: string | null, take: number): Promise<string[]>;
  /**
   * Re-derives the NPL flag (any active loan at or past its provider's
   * threshold in days past due) for one borrower, or all; returns how many changed.
   */
  refreshNplFlags(borrowerId?: string): Promise<number>;
  /**
   * Whether the loan was booked on a payout core banking has not confirmed and
   * that is still being reconciled: it takes no repayment until then.
   */
  payoutUnconfirmed(loanId: string): Promise<boolean>;
}

export const LOANS = Symbol('LoanRepository');
