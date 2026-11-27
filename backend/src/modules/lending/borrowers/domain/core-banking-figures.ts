import type { CbsCustomerInfo, CbsStatementLine } from '#modules/lending/domain/core-banking-data.js';

/**
 * A borrower's core-banking figures for scoring: for the account they chose
 * (every verified account until they choose), the customer record and six
 * months of statement, reduced straight away to the handful of numbers in
 * CORE_BANKING_FIELDS. Kept (settings), so a borrower browsing products does
 * not send the bank a statement request per tap.
 */

export interface FiguresPolicy {
  /** Figures older than this are fetched again. */
  refreshAfterMs: number;
  /** Figures older than this are not used for a decision at all. */
  maxAgeMs: number;
}

/** A fetch that has run this long belongs to a process that stopped. */
export const ABANDONED_FETCH_MS = 10 * 60 * 1000;
/** After a failed attempt, wait this long before asking the bank again. */
export const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
export const STATEMENT_MONTHS = 6;

export type CoreBankingValues = Record<string, number | string>;

const round2 = (n: number) => Math.round(n * 100) / 100;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** YYYY-MM keys of the `count` calendar months ending with the month of `endIso`, oldest first. */
export function monthWindow(endIso: string, count = STATEMENT_MONTHS): string[] {
  const [y = 0, m = 0] = endIso.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const date = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
    return date.toISOString().slice(0, 7);
  });
}

/** The first day of the statement window, for the request to the bank. */
export function windowStart(endIso: string, count = STATEMENT_MONTHS): Date {
  return new Date(`${monthWindow(endIso, count)[0]}-01T00:00:00Z`);
}

/**
 * Six months of statements, across all the borrower's accounts, as scoring figures.
 *
 * Money in and out are summed across accounts per month and the median month
 * is taken. Balances are per account at each month end — carried forward from
 * the last line seen — then added up across accounts.
 */
export function summarizeStatements(
  accounts: CbsStatementLine[][],
  endIso: string,
): CoreBankingValues {
  const months = monthWindow(endIso);
  const deposits = new Map(months.map((m) => [m, 0]));
  const withdrawals = new Map(months.map((m) => [m, 0]));
  const balances = new Map<string, number>();
  const sources = new Set<string>();
  let depositCount = 0;

  for (const lines of accounts) {
    const inWindow = lines
      .filter((l) => l.date && deposits.has(l.date.slice(0, 7)))
      .sort((a, b) => a.date!.localeCompare(b.date!));
    for (const line of inWindow) {
      const month = line.date!.slice(0, 7);
      if (line.credit > 0) {
        deposits.set(month, deposits.get(month)! + line.credit);
        depositCount += 1;
        if (line.counterparty) sources.add(line.counterparty.toLowerCase());
      }
      if (line.debit > 0) withdrawals.set(month, withdrawals.get(month)! + line.debit);
    }
    let carried: number | null = null;
    for (const month of months) {
      const last = inWindow.filter((l) => l.date!.startsWith(month) && l.balance !== null).pop();
      if (last) carried = last.balance;
      if (carried !== null) balances.set(month, (balances.get(month) ?? 0) + carried);
    }
  }

  const totalIn = [...deposits.values()].reduce((a, b) => a + b, 0);
  const totalOut = [...withdrawals.values()].reduce((a, b) => a + b, 0);
  const monthEnd = [...balances.values()];
  const values: CoreBankingValues = {
    avgMonthlyDeposit: round2(median([...deposits.values()])),
    avgMonthlyWithdrawal: round2(median([...withdrawals.values()])),
    activeMonths: [...deposits.values()].filter((v) => v > 0).length,
    depositCount,
    depositSources: sources.size,
  };
  if (monthEnd.length) {
    values.avgBalance = round2(monthEnd.reduce((a, b) => a + b, 0) / monthEnd.length);
    values.lowestBalance = round2(Math.min(...monthEnd));
  }
  if (totalIn > 0) values.withdrawalToDepositPercent = Math.round((totalOut / totalIn) * 100);
  return values;
}

function wholeYearsBetween(fromIso: string, toIso: string) {
  const [fy = 0, fm = 0, fd = 0] = fromIso.split('-').map(Number);
  const [ty = 0, tm = 0, td = 0] = toIso.split('-').map(Number);
  return ty - fy - (tm < fm || (tm === fm && td < fd) ? 1 : 0);
}

function wholeMonthsBetween(fromIso: string, toIso: string) {
  const [fy = 0, fm = 0, fd = 0] = fromIso.split('-').map(Number);
  const [ty = 0, tm = 0, td = 0] = toIso.split('-').map(Number);
  return (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0);
}

/** Where a borrower belongs: the branch of the account opened first. */
export function homeBranch(infos: ReadonlyArray<Pick<CbsCustomerInfo, 'branchCode' | 'accountOpeningDate'>>): string | null {
  const [oldest] = infos
    .filter((i) => i.branchCode)
    .sort((a, b) => (a.accountOpeningDate ?? '9999').localeCompare(b.accountOpeningDate ?? '9999'));
  return oldest?.branchCode ?? null;
}

/** The customer record as scoring figures. The same customer across accounts; the oldest account sets time with the bank. */
export function summarizeCustomer(infos: CbsCustomerInfo[], todayIso: string): CoreBankingValues {
  const first = <K extends keyof CbsCustomerInfo>(key: K) =>
    infos.map((i) => i[key]).find((v) => v !== null && v !== undefined) ?? null;
  const values: CoreBankingValues = {};
  const income = first('netMonthlyIncome');
  if (typeof income === 'number') values.netMonthlyIncome = round2(income);
  const born = first('dateOfBirth');
  if (typeof born === 'string' && born <= todayIso)
    values.ageYears = wholeYearsBetween(born, todayIso);
  const opened = infos
    .map((i) => i.accountOpeningDate)
    .filter((d): d is string => Boolean(d) && d! <= todayIso)
    .sort()[0];
  if (opened) values.accountAgeMonths = wholeMonthsBetween(opened, todayIso);
  for (const key of ['occupation', 'region', 'city'] as const) {
    const text = first(key);
    if (typeof text === 'string') values[key] = text;
  }
  return values;
}

/**
 * Whether stored figures were read from the accounts scoring reads now: the
 * account the borrower chose (`basis`), or every account (null) until they
 * choose. Figures of another account never decide a loan.
 */
export function sameBasis(profile: { basis?: string | null }, basis: string | null): boolean {
  return (profile.basis ?? null) === basis;
}

/** Whether a stored profile is recent and complete enough not to ask the bank again. */
export function profileIsCurrent(
  profile: { fetchedAt: Date | null; attemptedAt: Date; lastError: string | null; basis?: string | null } | null,
  now: Date,
  policy: FiguresPolicy,
  basis: string | null = null,
): boolean {
  if (!profile || !sameBasis(profile, basis)) return false;
  if (profile.lastError)
    return now.getTime() - profile.attemptedAt.getTime() < RETRY_AFTER_FAILURE_MS;
  return (
    profile.fetchedAt !== null && now.getTime() - profile.fetchedAt.getTime() < policy.refreshAfterMs
  );
}

/** Whether a stored profile may still decide a loan. */
export function figuresUsable(
  profile: { fetchedAt: Date | null; attemptedAt: Date; basis?: string | null } | null,
  now: Date,
  policy: FiguresPolicy,
  basis: string | null = null,
): boolean {
  if (!profile || !sameBasis(profile, basis)) return false;
  // Without a complete read, the figures are those of the accounts that answered at the last attempt.
  const readAt = profile.fetchedAt ?? profile.attemptedAt;
  return now.getTime() - readAt.getTime() < policy.maxAgeMs;
}

/** Whether a fetch is running, in this process or another. */
export function fetchIsRunning(profile: { startedAt: Date | null } | null, now: Date): boolean {
  return Boolean(profile?.startedAt) && now.getTime() - profile!.startedAt!.getTime() < ABANDONED_FETCH_MS;
}
