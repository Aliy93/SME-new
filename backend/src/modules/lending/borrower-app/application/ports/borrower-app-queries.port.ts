import type { Cents } from '#modules/lending/domain/money.js';
import type { LoanRecord } from '#modules/lending/servicing/domain/loan.js';

export interface BorrowerLoanRow {
  loan: LoanRecord;
  productName: string;
  providerName: string;
}

export interface BorrowerApplicationRow {
  id: string;
  applicationNo: string;
  productId: string;
  productName: string;
  providerId: string;
  providerName: string;
  requestedAmount: Cents;
  approvedAmount: Cents | null;
  status: string;
  reviewNote: string | null;
  loanId: string | null;
  documentSnapshot: string | null;
  createdAt: Date;
}

/** What the borrower app reads, always scoped to the signed-in borrower. */
export interface BorrowerAppQueries {
  /** Lenders with at least one product this borrower may see. */
  providers(phoneNumbers: readonly string[]): Promise<Array<{ id: string; name: string; colorHex: string; icon: string }>>;
  loans(borrowerId: string, options: { open?: boolean; take: number }): Promise<BorrowerLoanRow[]>;
  loan(borrowerId: string, loanId: string): Promise<BorrowerLoanRow | null>;
  applications(
    borrowerId: string,
    options: { statuses?: readonly string[]; take: number },
  ): Promise<BorrowerApplicationRow[]>;
  application(borrowerId: string, id: string): Promise<BorrowerApplicationRow | null>;
  payment(borrowerId: string, transactionId: string): Promise<{ status: string; loanId: string; receiptNo: string | null } | null>;
  loanSummary(borrowerId: string): Promise<{ byStatus: Record<string, number>; borrowed: Cents }>;
  /** Of these loans, the ones booked on a payout core banking has not confirmed (being reconciled). */
  unconfirmedPayouts(loanIds: readonly string[]): Promise<Set<string>>;
  acceptedTerms(borrowerId: string): Promise<string[]>;
}

export const BORROWER_APP_QUERIES = Symbol('BorrowerAppQueries');
