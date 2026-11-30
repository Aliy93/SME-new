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
  /** JSON of the loan terms the borrower agreed to when applying; null before they were kept. */
  agreedTerms: string | null;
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
    agreedTerms: string;
    /** AWAITING_DOCUMENTS while any document the product asks for is still being checked. */
    status: 'SUBMITTED' | 'AWAITING_DOCUMENTS';
  }): Promise<ApplicationRecord>;
  /** Records the reviewer's approval note and the documents the loan is granted on. */
  recordReview(
    id: string,
    review: { reviewerId: string; reviewerName: string; note: string | null; documentSnapshot: string },
  ): Promise<void>;
  /** SUBMITTED → APPROVED with the loan it became. */
  markApproved(id: string, amount: Cents, loanId: string): Promise<void>;
  setStatus(id: string, status: 'DISBURSED' | 'FAILED'): Promise<void>;
  /** SUBMITTED or AWAITING_DOCUMENTS → REJECTED; false when it was already decided. */
  rejectIfOpen(id: string, review: { reviewerId: string; reviewerName: string; reason: string }): Promise<boolean>;
  /** SUBMITTED or AWAITING_DOCUMENTS → CANCELLED for the borrower's own application; false otherwise. */
  cancelIfOpen(id: string, borrowerId: string): Promise<boolean>;
  acceptTerms(borrowerId: string, termsId: string): Promise<void>;
  hasAcceptedTerms(borrowerId: string, termsId: string): Promise<boolean>;
  /** Applications waiting for documents, oldest first. */
  waiting(filter: { borrowerId?: string; take: number }): Promise<ApplicationRecord[]>;
  /** AWAITING_DOCUMENTS → SUBMITTED, with the documents it now stands on; false when it no longer waits. */
  moveOn(id: string, documentSnapshot: string): Promise<boolean>;
  /** AWAITING_DOCUMENTS → LAPSED, the reason as its note; false when it no longer waits. */
  lapse(id: string, reason: string): Promise<boolean>;
}

export const APPLICATIONS = Symbol('ApplicationRepository');
