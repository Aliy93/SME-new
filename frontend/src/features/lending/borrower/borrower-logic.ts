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

/** Everything repaid on a loan so far, every part of it (minor units). */
export function repaidSoFar(lifetime: HomeLoan['lifetime']): number {
  return (
    lifetime.principalPaid +
    lifetime.interestPaid +
    lifetime.feePaid +
    lifetime.penaltyPaid +
    lifetime.taxPaid
  );
}

/** Largest whole part the repayment keypad takes (999,999,999). */
const KEYPAD_DIGITS = 9;

/**
 * The repayment keypad: the amount after one key ("0"–"9", "." or "back").
 * With `replace` (the amount was filled in for the borrower) a digit or the
 * point starts a new amount, as on a calculator; "back" edits the one there.
 * At most two decimals, no leading zeros.
 */
export function keypadInput(current: string, key: string, replace = false): string {
  if (key === 'back') return current.slice(0, -1);
  const base = replace ? '' : current;
  if (key === '.') return base.includes('.') ? base : `${base || '0'}.`;
  if (!/^\d$/.test(key)) return base;
  const [whole = '', fraction] = base.split('.');
  if (fraction !== undefined) return fraction.length >= 2 ? base : `${base}${key}`;
  if (whole === '0') return key;
  return whole.length >= KEYPAD_DIGITS ? base : `${base}${key}`;
}

/** What may stay of a typed amount: digits, one point and two decimals ("1,250.505" → "1250.50"). */
export function typedAmount(text: string): string {
  const clean = text.replace(/[^\d.]/g, '');
  const point = clean.indexOf('.');
  if (point === -1) return clean.slice(0, KEYPAD_DIGITS);
  const whole = clean.slice(0, point).slice(0, KEYPAD_DIGITS);
  const fraction = clean
    .slice(point + 1)
    .replace(/\./g, '')
    .slice(0, 2);
  return `${whole}.${fraction}`;
}

interface Schedule {
  outstanding: { total: number; principal: number };
  installments: ReadonlyArray<{
    number: number;
    principalDue: number;
    principalPaid: number;
    penaltyAccrued: number;
    penaltyPaid: number;
  }>;
}

/** The installments a payment reaches, of how many: "installment 2 of 3", "installments 1–2 of 3". */
export interface InstallmentsCovered {
  from: number;
  to: number;
  of: number;
}

/**
 * Which installments a payment of `amount` (minor units) goes to, in the
 * order the loan engine applies it: penalties, fees, interest and tax first,
 * then the loan itself, oldest installment first. The first one is always the
 * oldest still open; the last, where the loan part runs out. Null for a loan
 * in one payment, where the number would say nothing.
 */
export function installmentsCovered(loan: Schedule, amount: number): InstallmentsCovered | null {
  if (loan.installments.length < 2) return null;
  const open = [...loan.installments]
    .sort((a, b) => a.number - b.number)
    .filter((i) => i.principalDue > i.principalPaid || i.penaltyAccrued > i.penaltyPaid);
  const first = open[0];
  if (!first) return null;
  let loanPart = amount - (loan.outstanding.total - loan.outstanding.principal);
  let to = first.number;
  for (const installment of open) {
    if (loanPart <= 0) break;
    to = installment.number;
    loanPart -= installment.principalDue - installment.principalPaid;
  }
  return { from: first.number, to, of: loan.installments.length };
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
