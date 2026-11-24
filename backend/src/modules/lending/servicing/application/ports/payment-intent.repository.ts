import type { Cents } from '#modules/lending/domain/money.js';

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
  createdAt: Date;
  completedAt: Date | null;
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
  /** A pending payment for the loan started after `since`. */
  inFlight(loanId: string, since: Date): Promise<boolean>;
  /** The newest pending payment for the loan started after `since`, if any. */
  pendingFor(loanId: string, since: Date): Promise<PaymentIntentRecord | null>;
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
      callbackPayload?: string;
    },
  ): Promise<boolean>;
  markFailed(id: string, reason: string): Promise<void>;
  /** PENDING intents created before `before` become EXPIRED; returns how many. */
  expireBefore(before: Date): Promise<number>;
}

export const PAYMENT_INTENTS = Symbol('PaymentIntentRepository');
