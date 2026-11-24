import type { ApiSchemas } from '@/shared/api';
import { daysBetween, parseAmount } from './borrower-format';

type HomeLoan = ApiSchemas['LendingBorrowerHome']['loans'][number];
type Loan = Pick<HomeLoan, 'status' | 'daysPastDue' | 'asOf' | 'nextInstallment'>;

/** Round amounts people pick from (in currency units). */
const ROUND_AMOUNTS = [500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000];

/** Up to three round amounts inside the range, below its maximum (which gets its own pick). */
export function quickPicks(minMinor: number, maxMinor: number): number[] {
  const inside = ROUND_AMOUNTS.filter((a) => a * 100 >= minMinor && a * 100 < maxMinor);
  return inside.slice(-3);
}

/** Whether a typed amount is a number within the product's limits (minor units). */
export function inRange(text: string, limits: { minAmount: number; maxAmount: number }): boolean {
  const value = parseAmount(text);
  if (!Number.isFinite(value)) return false;
  const minor = Math.round(value * 100);
  return minor >= limits.minAmount && minor <= limits.maxAmount;
}

/** The loan that needs the borrower first: the most overdue, else the nearest due date. */
export function mostUrgentLoan<T extends Loan>(loans: readonly T[]): T | null {
  const active = loans.filter((l) => l.status === 'ACTIVE');
  const overdue = [...active]
    .filter((l) => l.daysPastDue > 0)
    .sort((a, b) => b.daysPastDue - a.daysPastDue)[0];
  if (overdue) return overdue;
  return (
    [...active]
      .filter((l) => l.nextInstallment)
      .sort((a, b) => a.nextInstallment!.dueDate.localeCompare(b.nextInstallment!.dueDate))[0] ??
    null
  );
}

/** Days before a due date when the navigation starts showing "Due". */
export const DUE_SOON_DAYS = 3;

/** Something to act on, not a count that is always there: a loan overdue, or due within three days. */
export function isDueSoon(loans: readonly Loan[]): boolean {
  return loans.some(
    (l) =>
      l.daysPastDue > 0 ||
      (l.nextInstallment !== null &&
        daysBetween(l.asOf, l.nextInstallment.dueDate) <= DUE_SOON_DAYS),
  );
}
