import type { XlsxCell, XlsxSheet } from '#core/infrastructure/export/xlsx-writer.js';
import { dayToIso, today } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import type { Cents } from '#modules/lending/domain/money.js';
import { NBE_CLASSES, nbeLabel, NON_PERFORMING_CLASSES, type NbeClass } from '#modules/lending/domain/report-helpers.js';
import { amountCell } from '#modules/lending/kernel/presentation/lending-file.dto.js';
import type { ReportPaging, ReportScope } from '../application/ports/report-queries.port.js';
import { DISBURSEMENT_SORTS, LOAN_SORTS, REPAYMENT_SORTS } from '../application/ports/report-queries.port.js';
import type { ReportRange, ReportsUseCases } from '../application/reports.use-cases.js';
import type { LoanStanding } from '../domain/book-figures.js';
import { NBE_RETURN_COLUMNS, nbeIdentifiers, nbeReturnRow } from '../domain/nbe-return.js';
import type { PayoutOutcome } from '../domain/report-rows.js';
import {
  DISBURSEMENT_ORDER,
  LOAN_ORDER,
  readSort,
  REPAYMENT_ORDER,
  type ReportKey,
} from './reports.dto.js';

/**
 * Every report as a sheet: the header and rows its CSV or Excel export has, and
 * its tab in a workbook of several. One definition per report, so a report
 * reads the same whether it is exported alone or with others. Headers are
 * English, as the bank files them.
 */

/** The most rows one report exports; past it the export is refused rather than cut short. */
export const EXPORT_ROW_LIMIT = 50_000;

const ALL: ReportPaging = { skip: 0, take: EXPORT_ROW_LIMIT };

export interface SheetFilters {
  q: string | null;
  classification: NbeClass | null;
  standing: LoanStanding | null;
  outcome: PayoutOutcome | null;
  channel: string | null;
  status: 'POSTED' | 'REVERSED' | null;
  /** `field:dir` of the report exported alone; a workbook keeps each report's own order. */
  sort: string | null;
}

export const NO_FILTERS: SheetFilters = {
  q: null,
  classification: null,
  standing: null,
  outcome: null,
  channel: null,
  status: null,
  sort: null,
};

export interface SheetContext {
  reports: ReportsUseCases;
  scope: ReportScope;
  range: ReportRange;
  filters: SheetFilters;
}

export interface ReportSheet extends XlsxSheet {
  /** The file name of the report exported alone, without its extension. */
  fileName: string;
}

const TITLES: Record<ReportKey, string> = {
  summary: 'Summary',
  loans: 'Loans',
  disbursements: 'Disbursements',
  repayments: 'Repayments',
  collections: 'Collections',
  'fund-utilization': 'Fund utilization',
  classification: 'NBE classification',
  aging: 'Days past due',
  'borrower-aging': 'Borrower aging',
  regulatory: 'NBE loan return',
  portfolio: 'Portfolio',
  income: 'Income',
  products: 'Products',
};

const STANDINGS: Record<LoanStanding, string> = {
  CURRENT: 'Current',
  OVERDUE: 'Overdue',
  NPL: 'Non-performing',
  PAID_OFF: 'Paid off',
  WRITTEN_OFF: 'Written off',
};

const OUTCOMES: Record<PayoutOutcome, string> = {
  PAID_OUT: 'Paid out',
  FAILED: 'Failed',
  AWAITING: 'Awaiting the bank',
  RETURNED: 'Returned by the bank',
};

const iso = (d: Date | string | null | undefined) => (d instanceof Date ? d.toISOString() : (d ?? ''));
const money = (cents: Cents | null) => (cents === null ? '' : amountCell(cents));
/** A share as a percentage with two decimals, blank when there is nothing to divide by. */
const percent = (part: number, whole: number) => (whole > 0 ? Number(((part / whole) * 100).toFixed(2)) : '');

function sortOf<F extends string>(raw: string | null, fields: readonly F[], fallback: { field: F; dir: 'asc' | 'desc' }) {
  const sort = readSort(raw, fields, fallback);
  if (!sort) throw new ApiError(400, `Sort by one of ${fields.join(', ')}.`, 'sort');
  return sort;
}

/** Refuses an export that would be cut short. */
function complete(total: number): void {
  if (total > EXPORT_ROW_LIMIT) {
    throw new ApiError(
      400,
      `This export would hold ${total} rows, more than ${EXPORT_ROW_LIMIT}. Choose a shorter period, a provider or a branch.`,
      'from',
    );
  }
}

type Builder = (ctx: SheetContext) => Promise<{ header: string[]; rows: XlsxCell[][]; ranged: boolean }>;

const BUILDERS: Record<ReportKey, Builder> = {
  async summary({ reports, scope, range }) {
    const s = await reports.summary(scope, range);
    const { disbursed, collected, book } = s;
    const rows: XlsxCell[][] = [
      ['Period from', dayToIso(range.from)],
      ['Period to', dayToIso(range.to)],
      ['Disbursed', money(disbursed.amount)],
      ['Loans disbursed', disbursed.loans],
      ['Borrowers served', disbursed.borrowers],
      ['Average loan size', money(disbursed.loans ? Math.round(disbursed.amount / disbursed.loans) : 0)],
      ['Collected', money(collected.amount)],
      ['Receipts', collected.receipts],
      ['Principal collected', money(collected.principal)],
      ['Interest collected', money(collected.interest)],
      ['Fees collected', money(collected.fee)],
      ['Penalties collected', money(collected.penalty)],
      ['Tax collected', money(collected.tax)],
      ['Overpayments received', money(collected.excess)],
      ['Collections vs disbursements %', percent(collected.amount, disbursed.amount)],
      ['Outstanding today', money(book.outstanding.amount)],
      ['Principal outstanding today', money(book.outstanding.principal)],
      ['Loans outstanding today', book.outstanding.loans],
      ['Overdue today', money(book.overdue.amount)],
      ['Overdue principal today', money(book.overdue.principal)],
      ['Loans overdue today', book.overdue.loans],
      ['Portfolio at risk % (principal 1+ days past due)', percent(book.overdue.principal, book.outstanding.principal)],
      ['NPL principal today (90+ days)', money(book.npl.principal)],
      ['NPL loans today', book.npl.loans],
      ['NPL ratio %', percent(book.npl.principal, book.outstanding.principal)],
      ['Balances current to', s.accruedThrough ?? ''],
    ];
    return { header: ['Figure', 'Value'], rows, ranged: true };
  },

  async loans({ reports, scope, range, filters }) {
    const { rows, total, totals } = await reports.loans(
      scope,
      { from: range.from, to: range.to, q: filters.q, standing: filters.standing },
      sortOf(filters.sort, LOAN_SORTS, LOAN_ORDER),
      ALL,
    );
    complete(total);
    return {
      ranged: true,
      header: ['Loan', 'Status', 'Standing', 'Classification', 'Provider', 'Product', 'Borrower name', 'Phone', 'Account', 'Disbursed', 'Maturity', 'Principal', 'Principal outstanding', 'Interest outstanding', 'Fees outstanding', 'Penalties outstanding', 'Tax outstanding', 'Total outstanding', 'Overpayment held', 'Days past due', 'Interest accrued', 'Fees charged', 'Penalties accrued', 'Principal paid', 'Written off', 'Accrued through'],
      rows: [
        ...rows.map((x) => [x.loanNumber, x.status, x.standing ? STANDINGS[x.standing] : '', x.classification ? nbeLabel(x.classification) : '', x.provider, x.product, x.borrowerName ?? '', x.borrowerPhone, x.account, x.disbursementDate ?? '', x.maturityDate ?? '', amountCell(x.principalAmount), amountCell(x.principal), amountCell(x.interest), amountCell(x.fee), amountCell(x.penalty), amountCell(x.tax), amountCell(x.totalOutstanding), amountCell(x.overpayment), x.daysPastDue, amountCell(x.interestAccrued), amountCell(x.feeCharged), amountCell(x.penaltyAccrued), amountCell(x.principalPaid), amountCell(x.writtenOff), x.accruedThrough ?? '']),
        ['Total', `${totals.loans} loans`, '', '', '', '', '', '', '', '', '', amountCell(totals.principalAmount), amountCell(totals.principal), amountCell(totals.interest), amountCell(totals.fee), amountCell(totals.penalty), amountCell(totals.tax), amountCell(totals.totalOutstanding), amountCell(totals.credit)],
      ],
    };
  },

  async disbursements({ reports, scope, range, filters }) {
    const { rows, total, totals } = await reports.disbursements(
      scope,
      { from: range.from, to: range.to, q: filters.q, outcome: filters.outcome },
      sortOf(filters.sort, DISBURSEMENT_SORTS, DISBURSEMENT_ORDER),
      ALL,
    );
    complete(total);
    return {
      ranged: true,
      header: ['Requested at', 'Disbursement date', 'Loan', 'Provider', 'Product', 'Borrower phone', 'Borrower name', 'Debit account', 'Credit account (customer)', 'Outcome', 'Last attempt', 'Attempts', 'Principal', 'Credited by core banking', 'Difference', 'CBS reference', 'HTTP status', 'Error', 'Returned at', 'Return reference', 'Maturity date', 'Loan status'],
      rows: [
        ...rows.map((x) => [iso(x.requestedAt), x.disbursementDay === null ? '' : dayToIso(x.disbursementDay), x.loanNumber, x.provider, x.product, x.borrowerPhone, x.borrowerName ?? '', x.debitAccount ?? '', x.creditAccount, OUTCOMES[x.outcome], x.status ?? '', x.attempts, amountCell(x.principal), amountCell(x.credited), amountCell(x.principal - x.credited), x.cbsReference ?? '', x.httpStatus ?? '', x.error ?? '', iso(x.returnedAt), x.returnReference ?? '', x.maturityDay === null ? '' : dayToIso(x.maturityDay), x.loanStatus]),
        ['Total', '', `${totals.loans} loans`, '', '', '', '', '', '', '', '', '', amountCell(totals.principal), amountCell(totals.credited), amountCell(totals.principal - totals.credited)],
      ],
    };
  },

  async repayments({ reports, scope, range, filters }) {
    const { rows, total, totals } = await reports.repayments(
      scope,
      { from: range.from, to: range.to, q: filters.q, channel: filters.channel, status: filters.status },
      sortOf(filters.sort, REPAYMENT_SORTS, REPAYMENT_ORDER),
      ALL,
    );
    complete(total);
    return {
      ranged: true,
      header: ['Receipt', 'Value date', 'Received at', 'Loan', 'Provider', 'Product', 'Borrower phone', 'Borrower name', 'Borrower account', 'Collection account', 'Channel', 'Source', 'External reference', 'Amount', 'Principal', 'Interest', 'Fees', 'Penalties', 'Tax', 'Overpayment', 'Status', 'Reversed at', 'Reversal reason', 'Loan status', 'Maturity date'],
      rows: [
        ...rows.map((x) => [x.receiptNo, dayToIso(x.valueDay), x.receivedAt.toISOString(), x.loanNumber, x.provider, x.product, x.borrowerPhone, x.borrowerName ?? '', x.account, x.collectionAccount ?? '', x.channel, x.source ?? '', x.externalReference ?? '', amountCell(x.amount), amountCell(x.principal), amountCell(x.interest), amountCell(x.fee), amountCell(x.penalty), amountCell(x.tax), amountCell(x.excess), x.status, iso(x.reversedAt), x.reversalReason ?? '', x.loanStatus, x.maturityDay === null ? '' : dayToIso(x.maturityDay)]),
        ['Total posted', '', '', `${totals.receipts} receipts`, '', '', '', '', '', '', '', '', '', amountCell(totals.amount), amountCell(totals.principal), amountCell(totals.interest), amountCell(totals.fee), amountCell(totals.penalty), amountCell(totals.tax), amountCell(totals.excess)],
      ],
    };
  },

  async collections({ reports, scope, range }) {
    const { rows, total } = await reports.collections(scope, range);
    return {
      ranged: true,
      header: ['Date', 'Provider', 'Receipts', 'Amount', 'Principal', 'Interest', 'Fees', 'Penalties', 'Tax', 'Overpayment', 'Principal outstanding at end of day', 'Loans outstanding at end of day'],
      rows: [
        ...rows.map((x) => [x.date, x.providerName, x.receipts, amountCell(x.amount), amountCell(x.principal), amountCell(x.interest), amountCell(x.fee), amountCell(x.penalty), amountCell(x.tax), amountCell(x.excess), amountCell(x.outstandingPrincipal), x.outstandingLoans]),
        ['Total', '', total.receipts, amountCell(total.amount), amountCell(total.principal), amountCell(total.interest), amountCell(total.fee), amountCell(total.penalty), amountCell(total.tax), amountCell(total.excess)],
      ],
    };
  },

  async 'fund-utilization'({ reports, scope, range }) {
    const rows = await reports.fundUtilization(scope, range);
    return {
      ranged: true,
      header: ['Provider', 'Capital', 'Loan fund (cash)', 'Reserved for pending disbursements', 'Available to lend', 'Principal outstanding', 'Utilization %', 'Disbursed in period', 'Principal recovered in period'],
      rows: rows.map((x) => [x.providerName, amountCell(x.capital), amountCell(x.cash), amountCell(x.reserved), amountCell(x.available), amountCell(x.principalOutstanding), x.utilization === null ? '' : Number((x.utilization * 100).toFixed(2)), amountCell(x.disbursed), amountCell(x.principalRecovered)]),
    };
  },

  async classification({ reports, scope }) {
    const { classification, total } = await reports.aging(scope, { classification: null, q: null });
    const cells = (x: Omit<(typeof classification)[number], 'providerId' | 'providerName'>) => [
      ...NBE_CLASSES.flatMap((c) => [x.classes[c.key].loans, amountCell(x.classes[c.key].principal), amountCell(x.classes[c.key].outstanding)]),
      x.total.loans,
      amountCell(x.total.principal),
      amountCell(x.total.outstanding),
      percent(NON_PERFORMING_CLASSES.reduce((sum, k) => sum + x.classes[k].principal, 0), x.total.principal),
    ];
    return {
      ranged: false,
      header: ['Provider', ...NBE_CLASSES.flatMap((c) => [`${c.label} loans`, `${c.label} principal`, `${c.label} outstanding`]), 'Total loans', 'Total principal', 'Total outstanding', 'NPL ratio %'],
      rows: [...classification.map((x) => [x.providerName, ...cells(x)]), ...(classification.length > 1 ? [['Total', ...cells(total)]] : [])],
    };
  },

  async aging({ reports, scope }) {
    const { buckets } = await reports.aging(scope, { classification: null, q: null });
    return {
      ranged: false,
      header: ['Days past due', 'Loans', 'Principal', 'Total outstanding'],
      rows: buckets.map((x) => [x.bucket, x.loans, amountCell(x.principal), amountCell(x.totalOutstanding)]),
    };
  },

  async 'borrower-aging'({ reports, scope, filters }) {
    const rows = await reports.borrowerAging(scope, { classification: filters.classification, q: filters.q });
    complete(rows.length);
    return {
      ranged: false,
      header: ['Borrower name', 'Phone', 'Accounts', 'Providers', 'Loans', 'Days past due', 'Classification', 'Principal', 'Interest', 'Fees', 'Penalties', 'Tax', 'Overdue principal', 'Total outstanding'],
      rows: rows.map((x) => [x.borrowerName ?? '', x.phoneNumber, x.accounts.join(' '), x.providers.join('; '), x.loanNumbers.join(' '), x.daysPastDue, nbeLabel(x.classification), amountCell(x.principal), amountCell(x.interest), amountCell(x.fee), amountCell(x.penalty), amountCell(x.tax), amountCell(x.overduePrincipal), amountCell(x.totalOutstanding)]),
    };
  },

  async regulatory({ reports, scope, range, filters }) {
    const { rows, documentTypes, total } = await reports.regulatory(scope, range, { q: filters.q, take: EXPORT_ROW_LIMIT });
    complete(total);
    return {
      ranged: true,
      header: NBE_RETURN_COLUMNS.map((c) => c.header),
      rows: rows.map((row) =>
        nbeReturnRow(row, nbeIdentifiers(row.documents, documentTypes, row.account)).map(({ value }) => {
          if (value.kind === 'amount') return money(value.value);
          if (value.kind === 'number') return value.value ?? '';
          return value.value;
        }),
      ),
    };
  },

  async portfolio({ reports, scope }) {
    const rows = await reports.portfolio(scope);
    return {
      ranged: false,
      header: ['Provider', 'Active loans', 'Principal', 'Interest', 'Fees', 'Penalties', 'Tax', 'Total outstanding', 'Overdue principal', 'PAR 1+', 'PAR 30+', 'PAR 90+', 'NPL borrowers', 'Fund cash', 'Reserved', 'Accrued through'],
      rows: rows.map((x) => [x.providerName, x.activeLoans, amountCell(x.principal), amountCell(x.interest), amountCell(x.fee), amountCell(x.penalty), amountCell(x.tax), amountCell(x.totalOutstanding), amountCell(x.overduePrincipal), amountCell(x.par1), amountCell(x.par30), amountCell(x.par90), x.nplBorrowers, x.cash === null ? '' : amountCell(x.cash), x.reserved === null ? '' : amountCell(x.reserved), x.accruedThrough ?? '']),
    };
  },

  async income({ reports, scope, range }) {
    const rows = await reports.income(scope, range);
    return {
      ranged: true,
      header: ['Provider', 'Interest earned', 'Fees earned', 'Penalties earned', 'Write-offs', 'Net income', 'Interest collected', 'Fees collected', 'Penalties collected', 'Tax charged', 'Tax collected'],
      rows: rows.map((x) => [x.providerName, amountCell(x.interestEarned), amountCell(x.feeEarned), amountCell(x.penaltyEarned), amountCell(x.writeOffs), amountCell(x.netIncome), amountCell(x.interestCollected), amountCell(x.feeCollected), amountCell(x.penaltyCollected), amountCell(x.taxCharged), amountCell(x.taxCollected)]),
    };
  },

  async products({ reports, scope }) {
    const rows = await reports.productPerformance(scope);
    return {
      ranged: false,
      header: ['Product', 'Provider', 'Status', 'Active loans', 'Principal outstanding', 'Past due loans', 'PAR 30+ principal', 'Loans paid out', 'Amount paid out', 'Paid off', 'Written off'],
      rows: rows.map((x) => [x.productName, x.providerName, x.status, x.activeLoans, amountCell(x.principalOutstanding), x.pastDueLoans, amountCell(x.par30), x.disbursedLoans, amountCell(x.disbursedAmount), x.paidOffLoans, x.writtenOffLoans]),
    };
  },
};

/** A report as a sheet. */
export async function reportSheet(report: ReportKey, ctx: SheetContext): Promise<ReportSheet> {
  const { header, rows, ranged } = await BUILDERS[report](ctx);
  const stamp = ranged ? `${dayToIso(ctx.range.from)}_${dayToIso(ctx.range.to)}` : dayToIso(today());
  return { name: TITLES[report], fileName: `${report}_${stamp}`, header, rows };
}
