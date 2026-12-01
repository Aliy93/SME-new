import type { Day } from '#modules/lending/domain/business-date.js';
import type { Cents } from '#modules/lending/domain/money.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';
import type { LoanStanding } from '#modules/lending/reports/domain/book-figures.js';
import type { PrincipalMovement } from '#modules/lending/reports/domain/principal-series.js';
import type {
  ActiveLoanRow,
  Allocation,
  CollectedDay,
  DisbursedDay,
  RegulatoryLoan,
  ReportProvider,
} from '#modules/lending/reports/domain/report-figures.js';
import type { LoanReportRecord, PayoutOutcome } from '#modules/lending/reports/domain/report-rows.js';

export type { LoanReportRecord, PayoutOutcome };

/** One provider, or every one; the borrowers of some branches, or of every one. */
export type ReportScope = StaffScope;

export type SortDir = 'asc' | 'desc';

/** A column to order a report by; every report adds its own tiebreaker, so pages never overlap. */
export interface ReportSort<F extends string = string> {
  field: F;
  dir: SortDir;
}

/** A slice of a report: `take` rows after `skip`. */
export interface ReportPaging {
  skip: number;
  take: number;
}

/** The report's search, and the same text read as a phone number ('' when it is not one). */
export interface ReportSearch {
  q: string | null;
  phone: string | null;
}

export const LOAN_SORTS = ['disbursed', 'maturity', 'principal', 'outstanding', 'dpd', 'loan', 'provider', 'borrower'] as const;
export const REPAYMENT_SORTS = ['date', 'amount', 'loan', 'receipt'] as const;
export const DISBURSEMENT_SORTS = ['date', 'principal', 'loan', 'provider'] as const;

/** The loan report's figures over every loan it lists, not only one page. */
export interface LoanReportTotals {
  loans: number;
  principalAmount: Cents;
  principal: Cents;
  interest: Cents;
  fee: Cents;
  penalty: Cents;
  tax: Cents;
  credit: Cents;
}

export interface LoanReportFilter extends ReportSearch {
  /** Disbursement dates. */
  from: Day;
  to: Day;
  standing: LoanStanding | null;
}

export interface RepaymentReportRow extends Allocation {
  id: string;
  receiptNo: string;
  valueDay: Day;
  receivedAt: Date;
  loanId: string;
  loanNumber: string;
  loanStatus: string;
  maturityDay: Day | null;
  provider: string;
  product: string;
  borrowerId: string;
  borrowerPhone: string;
  borrowerName: string | null;
  /** The borrower's account the loan was paid to. */
  account: string;
  /** The account the money was collected into: the one the payment was requested into, else the provider's. */
  collectionAccount: string | null;
  channel: string;
  /** Manual receipts: cash, bank transfer, cheque or other. */
  source: string | null;
  externalReference: string | null;
  status: string;
  reversedAt: Date | null;
  reversalReason: string | null;
}

export interface RepaymentReportFilter extends ReportSearch {
  /** Value dates. */
  from: Day;
  to: Day;
  channel: string | null;
  status: 'POSTED' | 'REVERSED' | null;
}

/** Receipts posted, and receipts reversed since, among those the report lists. */
export interface RepaymentReportTotals extends Allocation {
  receipts: number;
  reversed: { receipts: number; amount: Cents };
}

/** One loan's payout: its last attempt, and how many it took. */
export interface DisbursementReportRow {
  loanId: string;
  loanNumber: string;
  loanStatus: string;
  outcome: PayoutOutcome;
  provider: string;
  product: string;
  borrowerId: string;
  borrowerPhone: string;
  borrowerName: string | null;
  /** The provider's funding account the payout is debited from. */
  debitAccount: string | null;
  creditAccount: string;
  /** When the first attempt was made. */
  requestedAt: Date | null;
  completedAt: Date | null;
  disbursementDay: Day | null;
  maturityDay: Day | null;
  attempts: number;
  /** The last attempt's status. */
  status: string | null;
  principal: Cents;
  /** What core banking confirmed it credited (0 until it does, and for a payout it returned). */
  credited: Cents;
  cbsReference: string | null;
  httpStatus: number | null;
  error: string | null;
  returnReference: string | null;
  returnedAt: Date | null;
}

export interface DisbursementReportFilter extends ReportSearch {
  /** Disbursement dates of loans paid out; the first request of the others. */
  from: Day;
  to: Day;
  outcome: PayoutOutcome | null;
}

export interface DisbursementReportTotals {
  loans: number;
  principal: Cents;
  credited: Cents;
  /** Loans and principal per payout outcome. */
  byOutcome: Record<PayoutOutcome, { loans: number; principal: Cents }>;
}

export interface ReportPage<R, T> {
  rows: R[];
  total: number;
  totals: T;
}

export interface DashboardCounts {
  submittedApplications: number;
  unknownDisbursements: number;
  /** Loans booked on a payout core banking did not confirm: to reconcile. */
  unconfirmedDisbursements: number;
  queuedDisbursements: number;
  /** Borrower documents waiting for the given reviewer scope (the bank's when null). */
  pendingDocuments: number;
  /** Of those, the ones sent before the review-time cutoff (0 when there is no target). */
  overdueDocuments: number;
  lentToDate: { amount: Cents; loans: number };
  borrowersServed: number;
  /** Every journal line's debits equal its credits, in scope. */
  ledgerBalanced: boolean;
}

/** The read side of the reports: rows straight from the book, scoped to a provider and to branches, or to all. */
export interface ReportQueries {
  /** Providers in display order. */
  providers(scope: ReportScope): Promise<ReportProvider[]>;
  activeLoans(scope: ReportScope): Promise<ActiveLoanRow[]>;
  /** Balances of the given system accounts. */
  accountBalances(
    scope: ReportScope,
    systemKeys: readonly string[],
  ): Promise<Array<{ providerId: string; systemKey: string; balance: Cents }>>;
  /** Posted receipts per value date. */
  collectedByDay(from: Day, to: Day, scope: ReportScope): Promise<CollectedDay[]>;
  /** Posted receipts per channel. */
  collectedByChannel(from: Day, to: Day, scope: ReportScope): Promise<Record<string, { receipts: number; amount: Cents }>>;
  /** Principal paid out per disbursement date. */
  disbursedByDay(from: Day, to: Day, scope: ReportScope): Promise<DisbursedDay[]>;
  /** Distinct borrowers with a loan disbursed in the period (or ever, without one). */
  borrowersDisbursed(period: { from: Day; to: Day } | null, scope: ReportScope): Promise<number>;
  /** Accrual-basis income for one provider: net movement on its income accounts, and tax charged. */
  earned(
    from: Day,
    to: Day,
    providerId: string,
  ): Promise<{ interest: Cents; fee: Cents; penalty: Cents; writeOffs: Cents; taxCharged: Cents }>;
  /** Loans disbursed in the period (not returned by the bank), a page of them, and figures over all of them. */
  loanReport(
    scope: ReportScope,
    filter: LoanReportFilter,
    sort: ReportSort<(typeof LOAN_SORTS)[number]>,
    page: ReportPaging,
  ): Promise<ReportPage<LoanReportRecord, LoanReportTotals>>;
  /** Receipts with a value date in the period, posted or reversed. */
  repaymentReport(
    scope: ReportScope,
    filter: RepaymentReportFilter,
    sort: ReportSort<(typeof REPAYMENT_SORTS)[number]>,
    page: ReportPaging,
  ): Promise<ReportPage<RepaymentReportRow, RepaymentReportTotals>>;
  /** Loans paid out in the period, and loans whose payout was first asked for in it and has not been paid. */
  disbursementReport(
    scope: ReportScope,
    filter: DisbursementReportFilter,
    sort: ReportSort<(typeof DISBURSEMENT_SORTS)[number]>,
    page: ReportPaging,
  ): Promise<ReportPage<DisbursementReportRow, DisbursementReportTotals>>;
  /** Net movements on the loans' principal (Loans receivable) per loan and business date, up to `to`. */
  principalMovements(scope: ReportScope, to: Day): Promise<PrincipalMovement[]>;
  /** The first disbursement date in scope; null before the first loan. */
  firstDisbursementDay(scope: ReportScope): Promise<Day | null>;
  regulatoryLoans(
    from: Day,
    to: Day,
    scope: ReportScope,
    search: { q: string | null; phone: string | null },
    page: { skip?: number; take?: number },
  ): Promise<{ loans: RegulatoryLoan[]; total: number }>;
  /** The bank's typed documents: the register's identifier columns. */
  registerDocumentTypes(): Promise<Array<{ id: string; name: string }>>;
  approvedTextDocuments(
    borrowerIds: readonly string[],
    documentTypeIds: readonly string[],
  ): Promise<Array<{ borrowerId: string; documentTypeId: string; value: string }>>;
  /** The borrowers' disbursed loans, oldest first. */
  disbursedHistory(
    borrowerIds: readonly string[],
  ): Promise<Array<{ id: string; borrowerId: string; providerId: string }>>;
  products(scope: ReportScope): Promise<Array<{ id: string; name: string; status: string; providerName: string }>>;
  /** Disbursed loans per product and status. */
  disbursedGroups(
    scope: ReportScope,
  ): Promise<Array<{ productId: string; status: string; loans: number; amount: Cents }>>;
  loanStatusCounts(scope: ReportScope): Promise<Map<string, number>>;
  dashboardCounts(
    scope: ReportScope,
    documentReviewer: string | null,
    documentsSentBefore: Date | null,
  ): Promise<DashboardCounts>;
}

export const REPORT_QUERIES = Symbol('ReportQueries');
