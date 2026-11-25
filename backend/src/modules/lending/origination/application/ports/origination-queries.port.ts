import type { Cents } from '#modules/lending/domain/money.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';
import type { ApplicationRecord } from './application.repository.js';

export interface OpenLoanFact {
  productId: string;
  providerId: string;
  status: string;
  principalAmount: Cents;
  principalOutstanding: Cents;
  productName: string;
  allowConcurrentLoans: boolean;
}

export interface ApplicationListRow {
  id: string;
  applicationNo: string;
  status: string;
  requestedAmount: Cents;
  approvedAmount: Cents | null;
  score: number | null;
  createdAt: Date;
  borrower: { id: string; fullName: string | null; phoneNumber: string; isNpl: boolean };
  product: { id: string; name: string; requiresReview: boolean };
  providerName: string;
}

export interface LegacyApplicationDocument {
  id: string;
  documentKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: Date;
}

/** What eligibility and the application screens read. */
export interface OriginationQueries {
  openLoans(borrowerId: string): Promise<OpenLoanFact[]>;
  pendingApplications(
    borrowerId: string,
    excludeApplicationId?: string,
  ): Promise<Array<{ productId: string; providerId: string; requestedAmount: Cents }>>;
  writtenOffLoans(borrowerId: string): Promise<number>;
  loanHistory(borrowerId: string): Promise<Array<{ status: string; repaymentBehavior: string | null; maxDaysPastDue: number }>>;
  /** Uploaded data rows (JSON) for these numbers at the provider, oldest first. */
  dataRows(phoneNumbers: readonly string[], providerId: string): Promise<string[]>;
  applications(
    filter: StaffScope & { status?: string; search?: string; borrowerId?: string },
    page: number,
    pageSize: number,
  ): Promise<{ rows: ApplicationListRow[]; total: number }>;
  applicationContext(application: ApplicationRecord): Promise<{
    borrower: { id: string; fullName: string | null; phoneNumber: string; status: string; isNpl: boolean };
    productName: string;
    providerName: string;
    legacyDocuments: LegacyApplicationDocument[];
    legacyRequiredDocuments: string;
    answers: Array<{ documentKey: string; value: string }>;
  }>;
  legacyDocument(id: string): Promise<(LegacyApplicationDocument & { applicationId: string; storageName: string }) | null>;
}

export const ORIGINATION_QUERIES = Symbol('OriginationQueries');
