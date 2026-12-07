import type { Cents } from '#modules/lending/domain/money.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';

export interface PaymentIntentRecord {
  id: string;
  transactionId: string;
  loanId: string;
  borrowerId: string;
  amount: Cents;
  channel: string;
  status: string;
  transactionTime: string;
  collectionAccountNo: string | null;
  gatewayReference: string | null;
  failureReason: string | null;
  failureCode: string | null;
  /** What the gateway said was paid, when it is not the amount asked for. */
  reportedAmount: Cents | null;
  createdAt: Date;
  completedAt: Date | null;
}

/** Why a wallet payment failed. */
export type PaymentFailure = 'AMOUNT_MISMATCH' | 'GATEWAY_FAILED' | 'NOT_STARTED';

/** A wallet payment whose money is not on the loan, for the settlement queue. */
export interface UnbookedPaymentRow extends PaymentIntentRecord {
  loan: {
    id: string;
    loanNumber: string;
    status: string;
    borrower: { fullName: string | null; phoneNumber: string };
    providerName: string;
  };
}

/** Wallet payments: one intent per payment started, claimed once by its callback. */
export interface PaymentIntentRepository {
  create(intent: {
    transactionId: string;
    loanId: string;
    borrowerId: string;
    amount: Cents;
    channel: 'SUPERAPP' | 'TEST';
    status: 'PENDING' | 'COMPLETED';
    transactionTime: string;
    collectionAccountNo: string | null;
  }): Promise<PaymentIntentRecord>;
  byTransactionId(transactionId: string): Promise<PaymentIntentRecord | null>;
  find(id: string): Promise<PaymentIntentRecord | null>;
  /** A pending payment for the loan started after `since`. */
  inFlight(loanId: string, since: Date): Promise<boolean>;
  /** The newest pending payment for the loan started after `since`, if any. */
  pendingFor(loanId: string, since: Date): Promise<PaymentIntentRecord | null>;
  /** The borrower's newest pending payment started after `since`, whatever the loan. */
  pendingForBorrower(borrowerId: string, since: Date): Promise<PaymentIntentRecord | null>;
  /**
   * Moves an intent out of PENDING/EXPIRED (the claim): false when another
   * callback got there first.
   */
  claim(
    id: string,
    next: {
      status: 'COMPLETED' | 'FAILED';
      gatewayReference: string | null;
      failureReason?: string;
      failureCode?: PaymentFailure;
      reportedAmount?: Cents | null;
      callbackPayload?: string;
    },
  ): Promise<boolean>;
  /**
   * Staff settled the payment from the bank's reference: PENDING, EXPIRED or
   * FAILED becomes COMPLETED. False when it was completed in the meantime.
   */
  settle(id: string, next: { gatewayReference: string; settledById: string; note: string | null }): Promise<boolean>;
  markFailed(id: string, reason: string): Promise<void>;
  /** Wallet payments not on their loan, newest first: those still pending only once older than `waitingSince`. */
  unbooked(
    filter: StaffScope & { status?: string; search?: string; loanId?: string; waitingSince: Date },
    page: number,
    pageSize: number,
  ): Promise<{ rows: UnbookedPaymentRow[]; total: number }>;
  /** PENDING intents created before `before` become EXPIRED; returns how many. */
  expireBefore(before: Date): Promise<number>;
}

export const PAYMENT_INTENTS = Symbol('PaymentIntentRepository');
