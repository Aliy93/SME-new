import type { Day } from '#modules/lending/domain/business-date.js';
import type { PaymentAllocation } from '#modules/lending/domain/engine.js';
import type { Cents } from '#modules/lending/domain/money.js';

export interface RepaymentRecord {
  id: string;
  receiptNo: string;
  loanId: string;
  amount: Cents;
  valueDay: Day;
  receivedAt: Date;
  channel: string;
  paymentIntentId: string | null;
  externalReference: string | null;
  allocation: PaymentAllocation;
  journalId: string;
  status: string;
  reversedAt: Date | null;
  reversalReason: string | null;
}

export interface RepaymentRepository {
  /** A posted manual repayment with this reference at the provider, if any. */
  manualReferenceClash(providerId: string, reference: string): Promise<string | null>;
  create(repayment: {
    receiptNo: string;
    loanId: string;
    amount: Cents;
    valueDay: Day;
    channel: string;
    paymentIntentId: string | null;
    externalReference: string | null;
    allocation: PaymentAllocation;
    journalId: string;
    createdById: string | null;
  }): Promise<RepaymentRecord>;
  find(id: string): Promise<RepaymentRecord | null>;
  /** A loan’s repayments, newest first. */
  forLoan(loanId: string): Promise<RepaymentRecord[]>;
  markReversed(id: string, reversalJournalId: string, reason: string): Promise<void>;
}

export const REPAYMENTS = Symbol('RepaymentRepository');
