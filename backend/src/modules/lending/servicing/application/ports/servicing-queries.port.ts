import type { Day } from '#modules/lending/domain/business-date.js';
import type { Cents } from '#modules/lending/domain/money.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';
import type { LoanRecord } from '#modules/lending/servicing/domain/loan.js';
import type { RepaymentRecord } from './repayment.repository.js';

export interface LoanListRow {
  id: string;
  loanNumber: string;
  status: string;
  principal: Cents;
  outstanding: Cents;
  daysPastDue: number;
  borrower: { id: string; fullName: string | null; phoneNumber: string; branchCode: string | null };
  productName: string;
  providerName: string;
  disbursementDay: Day | null;
  maturityDay: Day | null;
  createdAt: Date;
}

export interface LoanFilter extends StaffScope {
  borrowerId?: string;
  status?: string;
  overdue?: boolean;
  search?: string;
}

export interface LoanContext {
  productName: string;
  providerName: string;
  borrower: { id: string; fullName: string | null; phoneNumber: string; isNpl: boolean; branchCode: string | null };
  application: { id: string; applicationNo: string };
  repayments: RepaymentRecord[];
  disbursements: Array<{
    id: string;
    attemptNo: number;
    status: string;
    amount: Cents;
    creditAccount: string;
    cbsReference: string | null;
    httpStatus: number | null;
    errorMessage: string | null;
    resolutionNote: string | null;
    createdAt: Date;
    completedAt: Date | null;
  }>;
  journals: Array<{
    id: string;
    journalNo: string;
    businessDay: Day;
    type: string;
    description: string;
    total: Cents;
    lines: Array<{ code: string; name: string; debit: Cents; credit: Cents; memo: string | null }>;
  }>;
}

export interface RepaymentRow {
  id: string;
  at: Date;
  /** The bank's FT number: typed in for a manual receipt, sent by the gateway for a wallet one. */
  reference: string | null;
  receiptNo: string | null;
  valueDay: Day;
  loan: { id: string; loanNumber: string; borrower: { fullName: string | null; phoneNumber: string }; providerName: string };
  channel: string;
  /** The collection account the money went into (or where the provider collects now). */
  creditAccount: string | null;
  amount: Cents;
  portions: { principal: Cents; interest: Cents; fee: Cents; penalty: Cents; tax: Cents; excess: Cents } | null;
  status: string;
  note: string | null;
}

/** What staff screens show about loans and repayments. Read-only. */
export interface ServicingQueries {
  loans(filter: LoanFilter, page: number, pageSize: number): Promise<{ rows: LoanListRow[]; total: number }>;
  loanContext(loan: LoanRecord): Promise<LoanContext>;
  /** Repayments and failed/expired wallet payments in a date range, newest first. */
  repayments(
    filter: StaffScope & { from: Day; to: Day; channel?: string; status?: string },
    page: number,
    pageSize: number,
  ): Promise<{ rows: RepaymentRow[]; repaymentCount: number; failedCount: number; posted: Cents }>;
  /** Loans with an installment due on a day (for reminders), with the borrower's number. */
  dueOn(day: Day): Promise<Array<{ loanId: string; loanNumber: string; phone: string; providerId: string; due: Cents }>>;
}

export const SERVICING_QUERIES = Symbol('ServicingQueries');
