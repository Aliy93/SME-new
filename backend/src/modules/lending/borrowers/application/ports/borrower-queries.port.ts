import type { Cents } from '#modules/lending/domain/money.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';

export interface BorrowerListRow {
  id: string;
  phoneNumber: string;
  fullName: string | null;
  status: string;
  isNpl: boolean;
  branchCode: string | null;
  loanCount: number;
  activeLoans: number;
  maxDaysPastDue: number;
  lastSeenAt: Date;
}

export interface BorrowerApplicationRow {
  id: string;
  applicationNo: string;
  productName: string;
  status: string;
  requestedAmount: Cents;
  createdAt: Date;
}

export interface BorrowerDataRowView {
  dataSet: string;
  providerName: string;
  data: string;
  updatedAt: Date;
}

/** What staff screens show about borrowers. Read-only. */
export interface BorrowerQueries {
  page(
    filter: StaffScope & { search?: string; npl?: boolean; status?: string },
    page: number,
    pageSize: number,
  ): Promise<{ rows: BorrowerListRow[]; total: number }>;
  applications(borrowerId: string, providerId: string | null, take: number): Promise<BorrowerApplicationRow[]>;
  dataRows(phoneNumbers: readonly string[], providerId: string | null): Promise<BorrowerDataRowView[]>;
}

export const BORROWER_QUERIES = Symbol('BorrowerQueries');
