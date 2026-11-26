import { dayToIso, type Day } from '#modules/lending/domain/business-date.js';
import type { Cents } from '#modules/lending/domain/money.js';
import { parseTerms, type LoanTerms } from '#modules/lending/domain/terms.js';
import { parseJson } from '#modules/lending/domain/validation.js';
import { facilityType, type FacilityType } from './nbe-return.js';
import { positionKey, type PrincipalPosition } from './principal-series.js';
import {
  classifyNbe,
  describeInterest,
  describeServiceFee,
  NBE_CLASSES,
  nbeLabel,
  NON_PERFORMING_CLASSES,
  repaymentFrequency,
  splitFullName,
  trendKey,
  trendKeys,
  type NbeClass,
  type TrendGranularity,
} from '#modules/lending/domain/report-helpers.js';

/**
 * The arithmetic of the management reports, over rows the query port has
 * already read. Everything reads either the ledger or the loans' stored
 * balances — nothing replays loan histories — so balances are current to the
 * last accrual run, which each report states.
 */

// ── Inputs ──────────────────────────────────────────────────────────────────

export interface ReportProvider {
  id: string;
  name: string;
  reservedFunds: Cents;
  nplThresholdDays: number;
}

/** An active loan's stored balances. */
export interface ActiveLoanRow {
  id: string;
  loanNumber: string;
  providerId: string;
  providerName: string;
  productId: string;
  borrowerId: string;
  borrowerName: string | null;
  borrowerPhone: string;
  disbursementAccount: string;
  daysPastDue: number;
  principal: Cents;
  interest: Cents;
  fee: Cents;
  penalty: Cents;
  tax: Cents;
  overduePrincipal: Cents;
  accruedThrough: Day | null;
}

export interface Allocation {
  amount: Cents;
  principal: Cents;
  interest: Cents;
  fee: Cents;
  penalty: Cents;
  tax: Cents;
  excess: Cents;
}

/** Posted receipts on one value date. */
export interface CollectedDay extends Allocation {
  day: Day;
  receipts: number;
}

export interface DisbursedDay {
  day: Day;
  amount: Cents;
  loans: number;
}

export const outstandingOf = (l: Pick<ActiveLoanRow, 'principal' | 'interest' | 'fee' | 'penalty' | 'tax'>): Cents =>
  l.principal + l.interest + l.fee + l.penalty + l.tax;

const emptyAllocation = (): Allocation => ({
  amount: 0,
  principal: 0,
  interest: 0,
  fee: 0,
  penalty: 0,
  tax: 0,
  excess: 0,
});

function addAllocation(target: Allocation, a: Allocation): void {
  target.amount += a.amount;
  target.principal += a.principal;
  target.interest += a.interest;
  target.fee += a.fee;
  target.penalty += a.penalty;
  target.tax += a.tax;
  target.excess += a.excess;
}

// ── Portfolio ───────────────────────────────────────────────────────────────

export interface PortfolioRow {
  providerId: string;
  providerName: string;
  activeLoans: number;
  principal: Cents;
  interest: Cents;
  fee: Cents;
  penalty: Cents;
  tax: Cents;
  totalOutstanding: Cents;
  overduePrincipal: Cents;
  par1: Cents;
  par30: Cents;
  par90: Cents;
  nplBorrowers: number;
  /** The provider's fund; null for a report of some branches, which have no fund of their own. */
  cash: Cents | null;
  reserved: Cents | null;
  accruedThrough: string | null;
}

/** The book today, per provider; cash is each provider's CASH account balance (null: do not show the fund). */
export function portfolio(
  providers: readonly ReportProvider[],
  loans: readonly ActiveLoanRow[],
  cashByProvider: ReadonlyMap<string, Cents> | null,
): PortfolioRow[] {
  return providers.map((provider) => {
    const row: PortfolioRow = {
      providerId: provider.id,
      providerName: provider.name,
      activeLoans: 0,
      principal: 0,
      interest: 0,
      fee: 0,
      penalty: 0,
      tax: 0,
      totalOutstanding: 0,
      overduePrincipal: 0,
      par1: 0,
      par30: 0,
      par90: 0,
      nplBorrowers: 0,
      cash: cashByProvider ? (cashByProvider.get(provider.id) ?? 0) : null,
      reserved: cashByProvider ? provider.reservedFunds : null,
      accruedThrough: null,
    };
    const npl = new Set<string>();
    let oldest: Day | null = null;
    for (const loan of loans) {
      if (loan.providerId !== provider.id) continue;
      row.activeLoans += 1;
      row.principal += loan.principal;
      row.interest += loan.interest;
      row.fee += loan.fee;
      row.penalty += loan.penalty;
      row.tax += loan.tax;
      row.overduePrincipal += loan.overduePrincipal;
      if (loan.daysPastDue >= 1) row.par1 += loan.principal;
      if (loan.daysPastDue >= 30) row.par30 += loan.principal;
      if (loan.daysPastDue >= 90) row.par90 += loan.principal;
      if (loan.daysPastDue >= provider.nplThresholdDays) npl.add(loan.borrowerId);
      if (loan.accruedThrough !== null) {
        oldest = oldest === null ? loan.accruedThrough : Math.min(oldest, loan.accruedThrough);
      }
    }
    row.totalOutstanding = row.principal + row.interest + row.fee + row.penalty + row.tax;
    row.nplBorrowers = npl.size;
    row.accruedThrough = oldest === null ? null : dayToIso(oldest);
    return row;
  });
}

// ── Aging ───────────────────────────────────────────────────────────────────

const PAR_BUCKETS = [
  { label: 'Current', min: 0, max: 0 },
  { label: '1–30 days', min: 1, max: 30 },
  { label: '31–60 days', min: 31, max: 60 },
  { label: '61–90 days', min: 61, max: 90 },
  { label: '91–180 days', min: 91, max: 180 },
  { label: 'Over 180 days', min: 181, max: Number.POSITIVE_INFINITY },
] as const;

export interface AgingRow {
  bucket: string;
  loans: number;
  principal: Cents;
  totalOutstanding: Cents;
}

export function aging(loans: readonly ActiveLoanRow[]): AgingRow[] {
  const rows = PAR_BUCKETS.map((b) => ({ bucket: b.label, loans: 0, principal: 0, totalOutstanding: 0 }));
  for (const loan of loans) {
    const index = PAR_BUCKETS.findIndex((b) => loan.daysPastDue >= b.min && loan.daysPastDue <= b.max);
    const row = rows[index === -1 ? rows.length - 1 : index]!;
    row.loans += 1;
    row.principal += loan.principal;
    row.totalOutstanding += outstandingOf(loan);
  }
  return rows;
}

// ── Collections ─────────────────────────────────────────────────────────────

export interface CollectionsRow extends Allocation {
  date: string;
  providerId: string;
  providerName: string;
  receipts: number;
  /** Principal still owed at the end of the day, read from the ledger. */
  outstandingPrincipal: Cents;
  /** Loans still owing principal at the end of the day. */
  outstandingLoans: number;
}

export interface CollectionsTotal extends Allocation {
  receipts: number;
}

/**
 * Receipts per provider and value date, latest day first, each next to the
 * principal the provider's loans still owed at the end of that day. The total
 * adds up the money received; balances are as of a day, so they are not added.
 */
export function collections(
  perProvider: ReadonlyArray<{ provider: { id: string; name: string }; days: readonly CollectedDay[] }>,
  positions: ReadonlyMap<string, PrincipalPosition>,
): { rows: CollectionsRow[]; total: CollectionsTotal } {
  const rows: CollectionsRow[] = [];
  const total: CollectionsTotal = { receipts: 0, ...emptyAllocation() };
  for (const { provider, days } of perProvider) {
    for (const { day, ...received } of days) {
      const position = positions.get(positionKey(provider.id, day));
      rows.push({
        ...received,
        date: dayToIso(day),
        providerId: provider.id,
        providerName: provider.name,
        outstandingPrincipal: position?.principal ?? 0,
        outstandingLoans: position?.loans ?? 0,
      });
      total.receipts += received.receipts;
      addAllocation(total, received);
    }
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || a.providerName.localeCompare(b.providerName));
  return { rows, total };
}

// ── Income ──────────────────────────────────────────────────────────────────

export interface IncomeRow {
  providerId: string;
  providerName: string;
  interestEarned: Cents;
  feeEarned: Cents;
  penaltyEarned: Cents;
  writeOffs: Cents;
  netIncome: Cents;
  interestCollected: Cents;
  feeCollected: Cents;
  penaltyCollected: Cents;
  taxCharged: Cents;
  taxCollected: Cents;
}

/** Earned (accrual basis: net movement on the income accounts) against collected (cash basis: receipts). */
export function incomeRow(
  provider: { id: string; name: string },
  earned: { interest: Cents; fee: Cents; penalty: Cents; writeOffs: Cents; taxCharged: Cents },
  collected: Allocation,
): IncomeRow {
  return {
    providerId: provider.id,
    providerName: provider.name,
    interestEarned: earned.interest,
    feeEarned: earned.fee,
    penaltyEarned: earned.penalty,
    writeOffs: earned.writeOffs,
    netIncome: earned.interest + earned.fee + earned.penalty - earned.writeOffs,
    interestCollected: collected.interest,
    feeCollected: collected.fee,
    penaltyCollected: collected.penalty,
    taxCharged: earned.taxCharged,
    taxCollected: collected.tax,
  };
}

// ── Overview ────────────────────────────────────────────────────────────────

export interface TrendPoint {
  period: string;
  disbursed: Cents;
  collected: Cents;
}

export interface OverviewReport {
  disbursed: { amount: Cents; loans: number; borrowers: number };
  collected: Allocation & { receipts: number };
  granularity: TrendGranularity;
  trend: TrendPoint[];
}

/** Money lent and money received in the period. */
export function movementTotals(
  disbursed: readonly DisbursedDay[],
  borrowers: number,
  collected: readonly CollectedDay[],
): Pick<OverviewReport, 'disbursed' | 'collected'> {
  const lent = { amount: 0, loans: 0, borrowers };
  for (const d of disbursed) {
    lent.amount += d.amount;
    lent.loans += d.loans;
  }
  const received = { receipts: 0, ...emptyAllocation() };
  for (const c of collected) {
    received.receipts += c.receipts;
    addAllocation(received, c);
  }
  return { disbursed: lent, collected: received };
}

/** What moved in the period: money lent and money received, with a trend. */
export function overview(
  from: Day,
  to: Day,
  granularity: TrendGranularity,
  disbursed: readonly DisbursedDay[],
  borrowers: number,
  collected: readonly CollectedDay[],
): OverviewReport {
  const series = new Map(
    trendKeys(from, to, granularity).map((period) => [period, { period, disbursed: 0, collected: 0 }]),
  );
  for (const d of disbursed) {
    const point = series.get(trendKey(d.day, granularity));
    if (point) point.disbursed += d.amount;
  }
  for (const c of collected) {
    const point = series.get(trendKey(c.day, granularity));
    if (point) point.collected += c.amount;
  }
  return {
    ...movementTotals(disbursed, borrowers, collected),
    granularity,
    trend: [...series.values()],
  };
}

/** The oldest day any of the loans is accrued through: balances are current to it. */
export function accruedThrough(loans: readonly ActiveLoanRow[]): string | null {
  let oldest: Day | null = null;
  for (const loan of loans) {
    if (loan.accruedThrough !== null) oldest = oldest === null ? loan.accruedThrough : Math.min(oldest, loan.accruedThrough);
  }
  return oldest === null ? null : dayToIso(oldest);
}

// ── NBE classification ──────────────────────────────────────────────────────

export interface ClassificationCell {
  loans: number;
  principal: Cents;
  outstanding: Cents;
}

export interface ClassificationRow {
  providerId: string;
  providerName: string;
  classes: Record<NbeClass, ClassificationCell>;
  total: ClassificationCell;
}

const emptyCell = (): ClassificationCell => ({ loans: 0, principal: 0, outstanding: 0 });

function emptyClasses(): Record<NbeClass, ClassificationCell> {
  return {
    PASS: emptyCell(),
    SPECIAL_MENTION: emptyCell(),
    SUBSTANDARD: emptyCell(),
    DOUBTFUL: emptyCell(),
    LOSS: emptyCell(),
  };
}

/** Every active loan classified by its days past due, per provider. */
export function classification(
  providers: ReadonlyArray<{ id: string; name: string }>,
  loans: readonly ActiveLoanRow[],
): ClassificationRow[] {
  const rows = new Map<string, ClassificationRow>(
    providers.map((p) => [p.id, { providerId: p.id, providerName: p.name, classes: emptyClasses(), total: emptyCell() }]),
  );
  for (const loan of loans) {
    const row = rows.get(loan.providerId);
    if (!row) continue;
    const outstanding = outstandingOf(loan);
    for (const cell of [row.classes[classifyNbe(loan.daysPastDue)], row.total]) {
      cell.loans += 1;
      cell.principal += loan.principal;
      cell.outstanding += outstanding;
    }
  }
  return [...rows.values()];
}

/** The per-provider classification added across providers. */
export function sumClassification(rows: readonly ClassificationRow[]): Omit<ClassificationRow, 'providerId' | 'providerName'> {
  const classes = emptyClasses();
  const total = emptyCell();
  for (const row of rows) {
    for (const c of NBE_CLASSES) {
      classes[c.key].loans += row.classes[c.key].loans;
      classes[c.key].principal += row.classes[c.key].principal;
      classes[c.key].outstanding += row.classes[c.key].outstanding;
    }
    total.loans += row.total.loans;
    total.principal += row.total.principal;
    total.outstanding += row.total.outstanding;
  }
  return { classes, total };
}

/** Principal in the non-performing classes, for the NPL ratio. */
export function nplPrincipal(row: Pick<ClassificationRow, 'classes'>): Cents {
  return NON_PERFORMING_CLASSES.reduce((sum, key) => sum + row.classes[key].principal, 0);
}

// ── Borrower aging ──────────────────────────────────────────────────────────

export interface BorrowerAgingRow {
  borrowerId: string;
  borrowerName: string | null;
  phoneNumber: string;
  providers: string[];
  loanNumbers: string[];
  /** The loan in the worst arrears, for the link. */
  worstLoanId: string;
  accounts: string[];
  daysPastDue: number;
  classification: NbeClass;
  principal: Cents;
  interest: Cents;
  fee: Cents;
  penalty: Cents;
  tax: Cents;
  overduePrincipal: Cents;
  totalOutstanding: Cents;
}

/**
 * Each borrower's active loans added together and classified by the worst of
 * them — a borrower is only as current as their most overdue loan. With no
 * class chosen, only borrowers with something past due are listed. `phone` is
 * the search already normalised as a phone number ('' when it is not one).
 */
export function borrowerAging(
  loans: readonly ActiveLoanRow[],
  filter: { classification?: NbeClass | null; q?: string | null; phone?: string },
): BorrowerAgingRow[] {
  const byBorrower = new Map<string, BorrowerAgingRow>();
  for (const loan of loans) {
    let row = byBorrower.get(loan.borrowerId);
    if (!row) {
      row = {
        borrowerId: loan.borrowerId,
        borrowerName: loan.borrowerName,
        phoneNumber: loan.borrowerPhone,
        providers: [],
        loanNumbers: [],
        worstLoanId: loan.id,
        accounts: [],
        daysPastDue: loan.daysPastDue,
        classification: 'PASS',
        principal: 0,
        interest: 0,
        fee: 0,
        penalty: 0,
        tax: 0,
        overduePrincipal: 0,
        totalOutstanding: 0,
      };
      byBorrower.set(loan.borrowerId, row);
    }
    if (!row.providers.includes(loan.providerName)) row.providers.push(loan.providerName);
    if (!row.accounts.includes(loan.disbursementAccount)) row.accounts.push(loan.disbursementAccount);
    row.loanNumbers.push(loan.loanNumber);
    if (loan.daysPastDue > row.daysPastDue) {
      row.daysPastDue = loan.daysPastDue;
      row.worstLoanId = loan.id;
    }
    row.principal += loan.principal;
    row.interest += loan.interest;
    row.fee += loan.fee;
    row.penalty += loan.penalty;
    row.tax += loan.tax;
    row.overduePrincipal += loan.overduePrincipal;
    row.totalOutstanding += outstandingOf(loan);
  }

  const q = filter.q?.trim().toLowerCase() ?? '';
  const phone = filter.phone ?? '';
  const rows: BorrowerAgingRow[] = [];
  for (const row of byBorrower.values()) {
    row.classification = classifyNbe(row.daysPastDue);
    if (filter.classification ? row.classification !== filter.classification : row.daysPastDue < 1) continue;
    if (
      q &&
      !(row.borrowerName ?? '').toLowerCase().includes(q) &&
      !(phone && row.phoneNumber.includes(phone)) &&
      !row.loanNumbers.some((n) => n.toLowerCase().includes(q)) &&
      !row.accounts.some((a) => a.includes(q))
    ) {
      continue;
    }
    rows.push(row);
  }
  return rows.sort((a, b) => b.daysPastDue - a.daysPastDue || b.totalOutstanding - a.totalOutstanding);
}

// ── Fund utilization ────────────────────────────────────────────────────────

export interface FundUtilizationRow {
  providerId: string;
  providerName: string;
  capital: Cents;
  cash: Cents;
  reserved: Cents;
  available: Cents;
  principalOutstanding: Cents;
  /** Principal lent out or committed, over everything the fund could lend; null for an empty fund. */
  utilization: number | null;
  disbursed: Cents;
  principalRecovered: Cents;
}

/**
 * How much of each provider's fund is at work. Cash still holds loans awaiting
 * disbursement (they leave it when the bank confirms), so those count as
 * committed rather than available.
 */
export function fundUtilization(
  p: PortfolioRow,
  figures: { capital: Cents; disbursed: Cents; principalRecovered: Cents },
): FundUtilizationRow {
  const cash = p.cash ?? 0;
  const reserved = p.reserved ?? 0;
  const committed = p.principal + reserved;
  const pool = p.principal + cash;
  return {
    providerId: p.providerId,
    providerName: p.providerName,
    capital: figures.capital,
    cash,
    reserved,
    available: cash - reserved,
    principalOutstanding: p.principal,
    utilization: pool > 0 ? committed / pool : null,
    disbursed: figures.disbursed,
    principalRecovered: figures.principalRecovered,
  };
}

// ── Products and loan status ────────────────────────────────────────────────

export interface ProductPerformanceRow {
  productId: string;
  productName: string;
  providerName: string;
  status: string;
  activeLoans: number;
  principalOutstanding: Cents;
  pastDueLoans: number;
  par30: Cents;
  /** Every loan the product has paid out, whatever became of it. */
  disbursedLoans: number;
  disbursedAmount: Cents;
  paidOffLoans: number;
  writtenOffLoans: number;
}

/** How each product's loans are doing. Draft or inactive products with no loans are left out. */
export function productPerformance(
  products: ReadonlyArray<{ id: string; name: string; status: string; providerName: string }>,
  disbursedGroups: ReadonlyArray<{ productId: string; status: string; loans: number; amount: Cents }>,
  active: readonly ActiveLoanRow[],
): ProductPerformanceRow[] {
  const rows = new Map<string, ProductPerformanceRow>(
    products.map((p) => [
      p.id,
      {
        productId: p.id,
        productName: p.name,
        providerName: p.providerName,
        status: p.status,
        activeLoans: 0,
        principalOutstanding: 0,
        pastDueLoans: 0,
        par30: 0,
        disbursedLoans: 0,
        disbursedAmount: 0,
        paidOffLoans: 0,
        writtenOffLoans: 0,
      },
    ]),
  );
  for (const group of disbursedGroups) {
    const row = rows.get(group.productId);
    if (!row) continue;
    row.disbursedLoans += group.loans;
    row.disbursedAmount += group.amount;
    if (group.status === 'PAID_OFF') row.paidOffLoans += group.loans;
    if (group.status === 'WRITTEN_OFF') row.writtenOffLoans += group.loans;
  }
  for (const loan of active) {
    const row = rows.get(loan.productId);
    if (!row) continue;
    row.activeLoans += 1;
    row.principalOutstanding += loan.principal;
    if (loan.daysPastDue >= 1) row.pastDueLoans += 1;
    if (loan.daysPastDue >= 30) row.par30 += loan.principal;
  }
  return [...rows.values()].filter((r) => r.status === 'ACTIVE' || r.disbursedLoans > 0);
}

export interface LoanStatusCount {
  key: string;
  label: string;
  loans: number;
}

/** Every loan by where it stands, with active loans split into current and past due. */
export function loanStatusSummary(byStatus: ReadonlyMap<string, number>, pastDue: number): LoanStatusCount[] {
  const count = (status: string) => byStatus.get(status) ?? 0;
  return [
    { key: 'CURRENT', label: 'Active — current', loans: count('ACTIVE') - pastDue },
    { key: 'PAST_DUE', label: 'Active — past due', loans: pastDue },
    { key: 'PENDING_DISBURSEMENT', label: 'Awaiting disbursement', loans: count('PENDING_DISBURSEMENT') },
    { key: 'PAID_OFF', label: 'Paid off', loans: count('PAID_OFF') },
    { key: 'WRITTEN_OFF', label: 'Written off', loans: count('WRITTEN_OFF') },
    { key: 'DISBURSEMENT_FAILED', label: 'Disbursement failed', loans: count('DISBURSEMENT_FAILED') },
    { key: 'REVERSED', label: 'Payout returned', loans: count('REVERSED') },
  ];
}

// ── Dashboard ───────────────────────────────────────────────────────────────

export interface DashboardMovement {
  today: { disbursed: Cents; collected: Cents };
  month: { disbursed: Cents; collected: Allocation };
  /** The last 14 business days, oldest first. */
  chart: Array<{ date: string; disbursed: Cents; collected: Cents }>;
}

/** Today, this month and the last fortnight, from daily disbursements and receipts. */
export function dashboardMovement(
  today: Day,
  monthStart: Day,
  disbursed: readonly DisbursedDay[],
  collected: readonly CollectedDay[],
): DashboardMovement {
  const chartStart = today - 13;
  const series = new Map<Day, { disbursed: Cents; collected: Cents }>();
  const point = (day: Day) => {
    const existing = series.get(day);
    if (existing) return existing;
    const created = { disbursed: 0, collected: 0 };
    series.set(day, created);
    return created;
  };
  const result: DashboardMovement = {
    today: { disbursed: 0, collected: 0 },
    month: { disbursed: 0, collected: emptyAllocation() },
    chart: [],
  };
  for (const d of disbursed) {
    if (d.day === today) result.today.disbursed += d.amount;
    if (d.day >= monthStart) result.month.disbursed += d.amount;
    if (d.day >= chartStart) point(d.day).disbursed += d.amount;
  }
  for (const c of collected) {
    if (c.day === today) result.today.collected += c.amount;
    if (c.day >= monthStart) addAllocation(result.month.collected, c);
    if (c.day >= chartStart) point(c.day).collected += c.amount;
  }
  result.chart = Array.from({ length: 14 }, (_, i) => {
    const day = chartStart + i;
    const p = series.get(day) ?? { disbursed: 0, collected: 0 };
    return { date: dayToIso(day), ...p };
  });
  return result;
}

// ── Regulatory loan register (National Bank) ────────────────────────────────

/** A loan disbursed in the period, with what the register needs about it. */
export interface RegulatoryLoan {
  id: string;
  loanNumber: string;
  status: string;
  providerId: string;
  providerName: string;
  productName: string;
  borrowerId: string;
  borrowerName: string | null;
  borrowerPhone: string;
  /** The loan's terms snapshot (JSON). */
  terms: string;
  disbursementAccount: string;
  disbursementDay: Day | null;
  maturityDay: Day | null;
  closedDay: Day | null;
  requestedAmount: Cents;
  principalAmount: Cents;
  principal: Cents;
  interest: Cents;
  fee: Cents;
  penalty: Cents;
  tax: Cents;
  daysPastDue: number;
  score: number | null;
  /** The borrower's core-banking profile values (JSON), if fetched. */
  profileValues: string | null;
}

export interface RegulatoryRow {
  loanId: string;
  loanNumber: string;
  status: string;
  provider: string;
  product: string;
  /** The facility type the National Bank's return reports the loan under. */
  facility: FacilityType;
  firstName: string;
  middleName: string;
  lastName: string;
  phoneNumber: string;
  account: string;
  region: string;
  city: string;
  occupation: string;
  monthlyIncome: number | null;
  /** Approved typed documents (TIN, ID numbers), by document type id. */
  documents: Record<string, string>;
  applicationAmount: Cents;
  approvedAmount: Cents;
  disbursementDate: string;
  maturityDate: string | null;
  durationDays: number | null;
  repaymentFrequency: string;
  interestRate: string;
  serviceCharge: string;
  outstanding: Cents;
  daysPastDue: number;
  classification: string;
  settlementDate: string | null;
  loanCycle: number;
  creditScore: number | null;
}

function profileOf(raw: string | null): Record<string, unknown> {
  const parsed = parseJson(raw, {});
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
}

const plain = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/**
 * One loan in the shape the National Bank's credit register asks for. Identity
 * comes from what the bank already holds: the name and verified account, the
 * core-banking profile (region, city, occupation, income) and the approved
 * typed documents. The platform does not keep gender or date of birth, so the
 * register does not carry them. `cycle` is the borrower's nth loan with this
 * provider (from their disbursed history, oldest first).
 */
export function regulatoryRow(
  loan: RegulatoryLoan,
  documents: Record<string, string>,
  history: ReadonlyArray<{ id: string; providerId: string }>,
): RegulatoryRow {
  const [firstName, middleName, lastName] = splitFullName(loan.borrowerName);
  const profile = profileOf(loan.profileValues);
  const income = profile.netMonthlyIncome;
  let terms: LoanTerms | null;
  try {
    terms = parseTerms(loan.terms);
  } catch {
    terms = null;
  }
  const cycle = history.filter((l) => l.providerId === loan.providerId).findIndex((l) => l.id === loan.id) + 1;
  const active = loan.status === 'ACTIVE';
  return {
    loanId: loan.id,
    loanNumber: loan.loanNumber,
    status: loan.status,
    provider: loan.providerName,
    product: loan.productName,
    facility: facilityType(loan.productName),
    firstName,
    middleName,
    lastName,
    phoneNumber: loan.borrowerPhone,
    account: loan.disbursementAccount,
    region: plain(profile.region),
    city: plain(profile.city),
    occupation: plain(profile.occupation),
    monthlyIncome: typeof income === 'number' ? income : null,
    documents,
    applicationAmount: loan.requestedAmount,
    approvedAmount: loan.principalAmount,
    disbursementDate: loan.disbursementDay === null ? '' : dayToIso(loan.disbursementDay),
    maturityDate: loan.maturityDay === null ? null : dayToIso(loan.maturityDay),
    durationDays: terms?.durationDays ?? null,
    repaymentFrequency: terms ? repaymentFrequency(terms.durationDays, terms.installmentCount) : '',
    interestRate: terms ? describeInterest(terms) : '',
    serviceCharge: terms ? describeServiceFee(terms) : '',
    outstanding: active ? outstandingOf(loan) : 0,
    daysPastDue: active ? loan.daysPastDue : 0,
    classification:
      loan.status === 'PAID_OFF'
        ? 'Closed'
        : loan.status === 'WRITTEN_OFF'
          ? 'Written off'
          : nbeLabel(classifyNbe(loan.daysPastDue)),
    settlementDate: loan.status === 'PAID_OFF' && loan.closedDay !== null ? dayToIso(loan.closedDay) : null,
    loanCycle: cycle > 0 ? cycle : 1,
    creditScore: loan.score,
  };
}
