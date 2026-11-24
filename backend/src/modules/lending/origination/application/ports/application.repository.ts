import type { Cents } from '#modules/lending/domain/money.js';

export interface ApplicationRecord {
  id: string;
  applicationNo: string;
  borrowerId: string;
  providerId: string;
  productId: string;
  requestedAmount: Cents;
  approvedAmount: Cents | null;
  score: number | null;
  eligibleAmount: Cents | null;
  disbursementAccount: string;
  status: string;
  reviewNote: string | null;
  reviewedById: string | null;
  reviewedByName: string | null;
  reviewedAt: Date | null;
  loanId: string | null;
  documentSnapshot: string | null;
  createdAt: Date;
}

/** Loan applications. Writes join the ambient transaction. */
export interface ApplicationRepository {
  find(id: string): Promise<ApplicationRecord | null>;
  create(application: {
    applicationNo: string;
    borrowerId: string;
    providerId: string;
    productId: string;
    requestedAmount: Cents;
    score: number | null;
    eligibleAmount: Cents;
    disbursementAccount: string;
    documentSnapshot: string;
  }): Promise<ApplicationRecord>;
  /** Records the reviewer's approval note and the documents the loan is granted on. */
  recordReview(
    id: string,
    review: { reviewerId: string; reviewerName: string; note: string | null; documentSnapshot: string },
  ): Promise<void>;
  /** SUBMITTED → APPROVED with the loan it became. */
  markApproved(id: string, amount: Cents, loanId: string): Promise<void>;
  setStatus(id: string, status: 'DISBURSED' | 'FAILED'): Promise<void>;
  /** SUBMITTED → REJECTED; false when it was already decided. */
  rejectIfSubmitted(id: string, review: { reviewerId: string; reviewerName: string; reason: string }): Promise<boolean>;
  /** SUBMITTED → CANCELLED for the borrower's own application; false otherwise. */
  cancelIfSubmitted(id: string, borrowerId: string): Promise<boolean>;
  acceptTerms(borrowerId: string, termsId: string): Promise<void>;
}

export const APPLICATIONS = Symbol('ApplicationRepository');
