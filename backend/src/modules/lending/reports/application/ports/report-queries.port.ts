import type { Day } from '#modules/lending/domain/business-date.js';
import type { Cents } from '#modules/lending/domain/money.js';
import type {
  ActiveLoanRow,
  Allocation,
  CollectedDay,
  DisbursedDay,
  RegulatoryLoan,
  ReportProvider,
} from '#modules/lending/reports/domain/report-figures.js';

/** `null` = every provider (platform staff); otherwise one provider. */
export type ProviderScope = string | null;

export interface DisbursementReportRow {
  id: string;
  loanId: string;
  requestedAt: Date;
  completedAt: Date | null;
  loanNumber: string;
  provider: string;
  product: string;
  borrowerPhone: string;
  borrowerName: string | null;
  account: string;
  amount: Cents;
  status: string;
  loanStatus: string;
  cbsReference: string | null;
  httpStatus: number | null;
  error: string | null;
}

export interface ReceiptReportRow extends Allocation {
  receiptNo: string;
  valueDay: Day;
  receivedAt: Date;
  loanNumber: string;
  provider: string;
  borrowerPhone: string;
  borrowerName: string | null;
  channel: string;
  externalReference: string | null;
  status: string;
  reversedAt: Date | null;
  reversalReason: string | null;
}

export interface LoanBookRow {
  loanNumber: string;
  status: string;
  provider: string;
  product: string;
  borrowerPhone: string;
  borrowerName: string | null;
  principalAmount: Cents;
  disbursementDay: Day | null;
  maturityDay: Day | null;
  principal: Cents;
  interest: Cents;
  fee: Cents;
  penalty: Cents;
  tax: Cents;
  credit: Cents;
  daysPastDue: number;
  interestAccrued: Cents;
  principalPaid: Cents;
  writtenOff: Cents;
  accruedThroughDay: Day | null;
}

export interface DashboardCounts {
  submittedApplications: number;
  unknownDisbursements: number;
  queuedDisbursements: number;
  /** Borrower documents waiting for the given reviewer scope (the bank's when null). */
  pendingDocuments: number;
  lentToDate: { amount: Cents; loans: number };
  borrowersServed: number;
  /** Every journal line's debits equal its credits, in scope. */
  ledgerBalanced: boolean;
}

/** The read side of the reports: rows straight from the book, scoped to a provider or all. */
export interface ReportQueries {
  /** Providers in display order. */
  providers(scope: ProviderScope): Promise<ReportProvider[]>;
  activeLoans(scope: ProviderScope): Promise<ActiveLoanRow[]>;
  /** Balances of the given system accounts. */
  accountBalances(
    scope: ProviderScope,
    systemKeys: readonly string[],
  ): Promise<Array<{ providerId: string; systemKey: string; balance: Cents }>>;
  /** Posted receipts per value date. */
  collectedByDay(from: Day, to: Day, scope: ProviderScope): Promise<CollectedDay[]>;
  /** Posted receipts per channel. */
  collectedByChannel(from: Day, to: Day, scope: ProviderScope): Promise<Record<string, { receipts: number; amount: Cents }>>;
  /** Principal paid out per disbursement date. */
  disbursedByDay(from: Day, to: Day, scope: ProviderScope): Promise<DisbursedDay[]>;
  /** Distinct borrowers with a loan disbursed in the period (or ever, without one). */
  borrowersDisbursed(period: { from: Day; to: Day } | null, scope: ProviderScope): Promise<number>;
  /** Accrual-basis income for one provider: net movement on its income accounts, and tax charged. */
  earned(
    from: Day,
    to: Day,
    providerId: string,
  ): Promise<{ interest: Cents; fee: Cents; penalty: Cents; writeOffs: Cents; taxCharged: Cents }>;
  disbursementAttempts(from: Day, to: Day, scope: ProviderScope): Promise<DisbursementReportRow[]>;
  /** Every receipt in the period, posted or reversed. */
  receipts(from: Day, to: Day, scope: ProviderScope): Promise<ReceiptReportRow[]>;
  regulatoryLoans(
    from: Day,
    to: Day,
    scope: ProviderScope,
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
  products(scope: ProviderScope): Promise<Array<{ id: string; name: string; status: string; providerName: string }>>;
  /** Disbursed loans per product and status. */
  disbursedGroups(
    scope: ProviderScope,
  ): Promise<Array<{ productId: string; status: string; loans: number; amount: Cents }>>;
  loanStatusCounts(scope: ProviderScope): Promise<Map<string, number>>;
  loanBook(scope: ProviderScope): Promise<LoanBookRow[]>;
  dashboardCounts(scope: ProviderScope, documentReviewer: string | null): Promise<DashboardCounts>;
}

export const REPORT_QUERIES = Symbol('ReportQueries');
