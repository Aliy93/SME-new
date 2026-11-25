import type { Day } from '#modules/lending/domain/business-date.js';
import type { GiveBack } from '#modules/lending/domain/backdating.js';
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
  /** Manual receipts: how the money came in. */
  paymentSource: string | null;
  note: string | null;
  allocation: PaymentAllocation;
  journalId: string;
  giveBack: GiveBack | null;
  giveBackJournalId: string | null;
  status: string;
  reversedAt: Date | null;
  reversalReason: string | null;
}

export interface RepaymentRepository {
  /**
   * Where this reference has already been recorded, if anywhere: the receipt of
   * a posted repayment (any channel), or the loan a wallet payment's money is
   * held on. A bank reference is looked for everywhere, any other at the provider.
   * `ownIntentId` is the wallet payment being booked, which carries it already.
   */
  referenceClash(providerId: string, reference: string, ownIntentId?: string | null): Promise<string | null>;
  create(repayment: {
    receiptNo: string;
    loanId: string;
    amount: Cents;
    valueDay: Day;
    channel: string;
    paymentIntentId: string | null;
    externalReference: string | null;
    paymentSource?: string | null;
    note?: string | null;
    allocation: PaymentAllocation;
    journalId: string;
    giveBack?: GiveBack | null;
    giveBackJournalId?: string | null;
    createdById: string | null;
  }): Promise<RepaymentRecord>;
  find(id: string): Promise<RepaymentRecord | null>;
  /** A loan’s repayments, newest first. */
  forLoan(loanId: string): Promise<RepaymentRecord[]>;
  markReversed(id: string, reversalJournalId: string, reason: string): Promise<void>;
}

export const REPAYMENTS = Symbol('RepaymentRepository');
