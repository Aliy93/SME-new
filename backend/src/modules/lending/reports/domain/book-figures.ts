import type { Cents } from '#modules/lending/domain/money.js';
import { classifyNbe, NON_PERFORMING_CLASSES } from '#modules/lending/domain/report-helpers.js';
import { outstandingOf, type ActiveLoanRow } from './report-figures.js';

/**
 * Where a loan stands, and the headline figures of the book. The pilot's
 * reports sorted loans into Current, Overdue, Defaulted and Paid; here
 * "defaulted" is the provider's own non-performing threshold, the one that
 * already marks NPL borrowers, so a loan reads the same on every screen.
 */

/** A paid-out loan: its arrears while active, otherwise how it ended. */
export const LOAN_STANDINGS = ['CURRENT', 'OVERDUE', 'NPL', 'PAID_OFF', 'WRITTEN_OFF'] as const;
export type LoanStanding = (typeof LOAN_STANDINGS)[number];

export function isLoanStanding(value: string | null | undefined): value is LoanStanding {
  return (LOAN_STANDINGS as readonly string[]).includes(value ?? '');
}

/**
 * The standing of a loan. An active loan is current with nothing past due,
 * overdue from its first day past due, and non-performing from the provider's
 * NPL threshold on. Null for a loan that never paid out or was returned.
 */
export function loanStanding(
  status: string,
  daysPastDue: number,
  nplThresholdDays: number,
): LoanStanding | null {
  if (status === 'PAID_OFF' || status === 'WRITTEN_OFF') return status;
  if (status !== 'ACTIVE') return null;
  if (daysPastDue <= 0) return 'CURRENT';
  return daysPastDue >= nplThresholdDays ? 'NPL' : 'OVERDUE';
}

/**
 * The loans a standing holds, as a status and a range of days past due
 * (`maxDays` exclusive), for one provider's threshold. The query turns it into
 * SQL; keeping it here keeps the rule and the filter the same.
 */
export interface StandingRule {
  status: 'ACTIVE' | 'PAID_OFF' | 'WRITTEN_OFF';
  minDays?: number;
  maxDays?: number;
}

export function standingRule(standing: LoanStanding, nplThresholdDays: number): StandingRule {
  switch (standing) {
    case 'CURRENT':
      return { status: 'ACTIVE', maxDays: 1 };
    case 'OVERDUE':
      return { status: 'ACTIVE', minDays: 1, maxDays: Math.max(1, nplThresholdDays) };
    case 'NPL':
      return { status: 'ACTIVE', minDays: Math.max(1, nplThresholdDays) };
    case 'PAID_OFF':
    case 'WRITTEN_OFF':
      return { status: standing };
  }
}

export interface BookFigure {
  /** Everything owed: principal, interest, fees, penalties and tax. */
  amount: Cents;
  principal: Cents;
  loans: number;
}

/** The book today: what is outstanding, what of it is past due, and what is non-performing. */
export interface BookHeadline {
  outstanding: BookFigure;
  /** Loans one day or more past due. */
  overdue: BookFigure;
  /** Loans in the National Bank's non-performing classes (90 days past due and more). */
  npl: BookFigure;
}

const emptyFigure = (): BookFigure => ({ amount: 0, principal: 0, loans: 0 });

function add(target: BookFigure, loan: ActiveLoanRow): void {
  target.amount += outstandingOf(loan);
  target.principal += loan.principal;
  target.loans += 1;
}

export function bookHeadline(loans: readonly ActiveLoanRow[]): BookHeadline {
  const headline: BookHeadline = { outstanding: emptyFigure(), overdue: emptyFigure(), npl: emptyFigure() };
  for (const loan of loans) {
    add(headline.outstanding, loan);
    if (loan.daysPastDue >= 1) add(headline.overdue, loan);
    if (NON_PERFORMING_CLASSES.includes(classifyNbe(loan.daysPastDue))) add(headline.npl, loan);
  }
  return headline;
}
