import { dayToIso, today, type Day } from '#modules/lending/domain/business-date.js';
import { accrue, delinquency, totalOutstanding, type LoanState } from '#modules/lending/domain/engine.js';
import type { Cents } from '#modules/lending/domain/money.js';
import { compileTerms, parseTerms, type LoanTerms } from '#modules/lending/domain/terms.js';
import { isEngineManaged, stateOf, type LoanRecord } from './loan.js';

/**
 * What a loan owes right now, for display. Stored balances are current to the
 * last accrual (normally last night); the gap to today is accrued in memory,
 * so every screen shows today's figure without writing anything. Amounts in
 * minor units.
 */
export type InstallmentStatus = 'PAID' | 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING' | 'WRITTEN_OFF';

export interface InstallmentView {
  number: number;
  dueDate: string;
  principalDue: Cents;
  principalPaid: Cents;
  penaltyAccrued: Cents;
  penaltyPaid: Cents;
  status: InstallmentStatus;
}

export interface LoanView {
  id: string;
  loanNumber: string;
  status: string;
  productName: string;
  providerName: string;
  currency: string;
  principal: Cents;
  disbursementAccount: string;
  disbursementDate: string | null;
  maturityDate: string | null;
  asOf: string;
  accruedThrough: string | null;
  outstanding: { principal: Cents; interest: Cents; fee: Cents; penalty: Cents; tax: Cents; total: Cents };
  credit: Cents;
  lifetime: {
    interestAccrued: Cents;
    feeCharged: Cents;
    penaltyAccrued: Cents;
    taxAccrued: Cents;
    principalPaid: Cents;
    interestPaid: Cents;
    feePaid: Cents;
    penaltyPaid: Cents;
    taxPaid: Cents;
    writtenOff: Cents;
  };
  daysPastDue: number;
  overduePrincipal: Cents;
  /**
   * When the loan is overdue, what must be paid today for nothing to be late
   * tomorrow: the principal of every installment due by today (the overdue
   * ones, and one falling due today) plus every charge owed. Zero when
   * nothing is overdue (then `nextInstallment` says what is due and when).
   */
  amountDueNow: Cents;
  /**
   * The next installment and what keeps the loan on track by its due date.
   * Payments clear charges before principal, so every figure counts them:
   *
   * - `amount`: everything to pay by the due date — `principalDueBy` plus
   *   every charge accrued to that day (`charges`).
   * - `payToday`: the same, paid today — less interest has built up.
   * - `principalDueBy`: unpaid principal of every installment due by then
   *   (any overdue ones and this one).
   * - `principal`: this installment's unpaid principal alone.
   */
  nextInstallment: {
    number: number;
    dueDate: string;
    amount: Cents;
    payToday: Cents;
    principal: Cents;
    principalDueBy: Cents;
    charges: Cents;
  } | null;
  installments: InstallmentView[];
  terms: LoanTerms;
  repaymentBehavior: string | null;
  createdAt: string;
  closedAt: string | null;
}

/**
 * What must be paid by `targetDay` for no installment due by then to be
 * left short: the unpaid principal of every installment due on or before it,
 * plus all charges accrued to that day. `today` is the same paid on
 * `asOfDay` instead, with the charges accrued so far. Null when the loan is
 * not active.
 *
 * Credit held on the loan is not taken off: it is an overpayment held for
 * refund, and no payment draws on it, so an amount that counted on it would
 * leave the installment short by that much.
 */
export function amountDueBy(
  loan: LoanRecord,
  targetDay: Day,
  asOfDay: Day = today(),
): { total: Cents; today: Cents; principal: Cents; charges: Cents } | null {
  const now = projectState(loan, asOfDay);
  if (!now || now.status !== 'ACTIVE') return null;
  const at =
    targetDay > now.accruedThrough ? accrue(now, compileTerms(parseTerms(loan.terms)), targetDay).state : now;
  const principal = at.installments
    .filter((i) => i.dueDay <= targetDay)
    .reduce((sum, i) => sum + Math.max(0, i.principalDue - i.principalPaid), 0);
  const chargesOf = (s: LoanState) => s.interest + s.fee + s.penalty + s.tax;
  const charges = chargesOf(at);
  return {
    total: principal + charges,
    today: principal + chargesOf(now),
    principal,
    charges,
  };
}

/** The loan's state as of a day (accrued in memory when behind). Null before disbursement. */
export function projectState(loan: LoanRecord, asOfDay: Day = today()): LoanState | null {
  if (!isEngineManaged(loan.status)) return null;
  const state = stateOf(loan);
  if (state.status !== 'ACTIVE' || asOfDay <= state.accruedThrough) return state;
  return accrue(state, compileTerms(parseTerms(loan.terms)), asOfDay).state;
}

export function buildLoanView(
  loan: LoanRecord,
  names: { productName: string; providerName: string },
  asOfDay: Day = today(),
): LoanView {
  const terms = parseTerms(loan.terms);
  const state = projectState(loan, asOfDay);
  const installments: InstallmentView[] = (state?.installments ?? []).map((i) => {
    const settled = i.principalPaid >= i.principalDue && i.penaltyPaid >= i.penaltyAccrued;
    const status: InstallmentStatus = settled
      ? 'PAID'
      : state?.status === 'WRITTEN_OFF'
        ? 'WRITTEN_OFF'
        : i.dueDay < asOfDay
          ? 'OVERDUE'
          : i.dueDay === asOfDay
            ? 'DUE_TODAY'
            : 'UPCOMING';
    return {
      number: i.number,
      dueDate: dayToIso(i.dueDay),
      principalDue: i.principalDue,
      principalPaid: i.principalPaid,
      penaltyAccrued: i.penaltyAccrued,
      penaltyPaid: i.penaltyPaid,
      status,
    };
  });
  const arrears = state ? delinquency(state, asOfDay) : { daysPastDue: 0, overduePrincipal: 0 };
  const charges = state ? state.interest + state.fee + state.penalty + state.tax : 0;
  // Overdue on the day another installment falls due: that one is due now too,
  // or it is late (and charged) tomorrow although the borrower paid what was asked.
  const principalDueByToday = (state?.installments ?? [])
    .filter((i) => i.dueDay <= asOfDay)
    .reduce((sum, i) => sum + Math.max(0, i.principalDue - i.principalPaid), 0);
  const next =
    state?.status === 'ACTIVE'
      ? state.installments.find((i) => i.principalPaid < i.principalDue && i.dueDay >= asOfDay)
      : undefined;
  const dueByNext = next ? amountDueBy(loan, next.dueDay, asOfDay) : null;
  return {
    id: loan.id,
    loanNumber: loan.loanNumber,
    status: state?.status ?? loan.status,
    productName: names.productName,
    providerName: names.providerName,
    currency: terms.currency,
    principal: loan.principalAmount,
    disbursementAccount: loan.disbursementAccount,
    disbursementDate: loan.disbursementDay === null ? null : dayToIso(loan.disbursementDay),
    maturityDate: loan.maturityDay === null ? null : dayToIso(loan.maturityDay),
    asOf: dayToIso(asOfDay),
    accruedThrough: loan.accruedThrough === null ? null : dayToIso(loan.accruedThrough),
    outstanding: {
      principal: state?.principal ?? 0,
      interest: state?.interest ?? 0,
      fee: state?.fee ?? 0,
      penalty: state?.penalty ?? 0,
      tax: state?.tax ?? 0,
      total: state ? totalOutstanding(state) : 0,
    },
    credit: state?.credit ?? loan.creditBalance,
    lifetime: {
      interestAccrued: state?.interestAccrued ?? 0,
      feeCharged: state?.feeCharged ?? 0,
      penaltyAccrued: state?.penaltyAccrued ?? 0,
      taxAccrued: state?.taxAccrued ?? 0,
      principalPaid: state?.principalPaid ?? 0,
      interestPaid: state?.interestPaid ?? 0,
      feePaid: state?.feePaid ?? 0,
      penaltyPaid: state?.penaltyPaid ?? 0,
      taxPaid: state?.taxPaid ?? 0,
      writtenOff: state?.writtenOff ?? 0,
    },
    daysPastDue: arrears.daysPastDue,
    overduePrincipal: arrears.overduePrincipal,
    amountDueNow: arrears.overduePrincipal > 0 ? principalDueByToday + charges : 0,
    nextInstallment:
      next && dueByNext
        ? {
            number: next.number,
            dueDate: dayToIso(next.dueDay),
            amount: dueByNext.total,
            payToday: dueByNext.today,
            principal: next.principalDue - next.principalPaid,
            principalDueBy: dueByNext.principal,
            charges: dueByNext.charges,
          }
        : null,
    installments,
    terms,
    repaymentBehavior: loan.repaymentBehavior,
    createdAt: loan.createdAt.toISOString(),
    closedAt: loan.closedAt?.toISOString() ?? null,
  };
}
