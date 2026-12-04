import { describe, expect, it } from 'vitest';
import {
  accrue,
  applyPayment,
  delinquency,
  openLoan,
  reversePayment,
  totalOutstanding,
  type LoanState,
} from '#modules/lending/domain/engine.js';
import { compileTerms, type LoanTerms } from '#modules/lending/domain/terms.js';
import { balancesOf, type LoanRecord } from './loan.js';
import { amountDueBy, buildLoanView } from './loan-view.js';

const D0 = 20_000; // an arbitrary business day
const vat = { name: 'VAT', ratePercent: '15', fee: true, interest: true, penalty: true };

/** Like the demo Quick Advance 14: ETB 25 fee, ETB 5 a day, VAT 15%, daily penalty when late. */
function terms(overrides: Partial<LoanTerms> = {}): LoanTerms {
  return {
    version: 1,
    currency: 'ETB',
    productCode: 'QA14',
    productName: 'Quick Advance 14',
    principal: '4000.00',
    durationDays: 14,
    installmentCount: 1,
    serviceFee: { type: 'FIXED', value: '25' },
    interest: { type: 'FIXED_DAILY', value: '5', basis: 'SIMPLE', afterMaturity: false },
    penaltyRules: [{ fromDay: 1, toDay: 30, type: 'FIXED', value: '15', frequency: 'DAILY' }],
    taxes: [vat],
    ...overrides,
  };
}

function loanFrom(t: LoanTerms): LoanRecord {
  const { state } = openLoan(compileTerms(t), D0);
  const { status, accruedThrough, ...balances } = balancesOf(state);
  return {
    ...balances,
    id: 'loan-1',
    loanNumber: 'LN-000184',
    applicationId: 'app-1',
    borrowerId: 'b-1',
    providerId: 'p-1',
    productId: 'pr-1',
    status,
    principalAmount: state.principal,
    terms: JSON.stringify(t),
    disbursementAccount: '1000234567890',
    disbursementDay: state.disbursementDay,
    maturityDay: state.maturityDay,
    accruedThrough,
    score: null,
    repaymentBehavior: null,
    closedAt: null,
    createdAt: new Date(0),
    installments: state.installments.map((i) => ({ ...i, id: `i-${i.number}`, settledAt: null })),
  };
}

const names = { productName: 'Quick Advance 14', providerName: 'Nile Microcredit' };

describe('the next installment as the borrower sees it', () => {
  it('includes every charge accrued to the due date, not just principal', () => {
    const t = terms();
    const loan = loanFrom(t);
    const next = buildLoanView(loan, names, D0 + 7).nextInstallment;
    const dueDay = loan.installments[0]!.dueDay;
    const payoffOnDueDay = totalOutstanding(accrue(stateFrom(loan), compileTerms(t), dueDay).state);

    expect(next?.principal).toBe(400_000);
    expect(next?.amount).toBe(payoffOnDueDay);
    expect(next?.amount).toBeGreaterThan(400_000);
    expect(next?.charges).toBe(payoffOnDueDay - 400_000);
  });

  it('settles the installment when paid on its due date; principal alone leaves it short', () => {
    const t = terms();
    const loan = loanFrom(t);
    const dueDay = loan.installments[0]!.dueDay;
    const atDue = accrue(stateFrom(loan), compileTerms(t), dueDay).state;
    const shown = amountDueBy(loan, dueDay, D0 + 7)!.total;

    const paidShown = applyPayment(atDue, shown).state.installments[0]!;
    expect(paidShown.principalPaid).toBe(paidShown.principalDue);

    const paidPrincipalOnly = applyPayment(atDue, 400_000).state.installments[0]!;
    expect(paidPrincipalOnly.principalPaid).toBeLessThan(paidPrincipalOnly.principalDue);
  });

  it('counts overdue principal from earlier installments', () => {
    const t = terms({ principal: '9000.00', durationDays: 90, installmentCount: 3 });
    const loan = loanFrom(t);
    const [first, second] = loan.installments;
    // A day after the first installment fell due, nothing paid.
    const view = buildLoanView(loan, names, first!.dueDay + 1);
    expect(view.nextInstallment?.number).toBe(2);
    const due = amountDueBy(loan, second!.dueDay, first!.dueDay + 1)!;
    expect(due.principal).toBe(first!.principalDue + second!.principalDue);
    expect(view.nextInstallment?.amount).toBe(due.total);
  });

  it('is null once the loan is no longer active', () => {
    const loan = { ...loanFrom(terms()), status: 'PAID_OFF' };
    expect(amountDueBy(loan, D0 + 14, D0)).toBeNull();
  });

  it('asks for less when paid today, with the charges so far, and that still settles the installment', () => {
    const t = terms();
    const loan = loanFrom(t);
    const today = D0 + 7;
    const next = buildLoanView(loan, names, today).nextInstallment!;
    expect(next.payToday).toBeLessThan(next.amount);

    const now = accrue(stateFrom(loan), compileTerms(t), today).state;
    const paid = applyPayment(now, next.payToday).state.installments[0]!;
    expect(paid.principalPaid).toBe(paid.principalDue);
  });

  // ETB 9,000 in three installments, five days after the first fell due: the
  // app once showed "3,316.25 if you pay today" (this installment's principal
  // and the charges), leaving the overdue 3,000.00 unpaid.
  it('counts overdue principal in the amount to pay today', () => {
    const t = terms({ principal: '9000.00', durationDays: 90, installmentCount: 3 });
    const loan = loanFrom(t);
    const [first, second] = loan.installments;
    const today = first!.dueDay + 5;
    const view = buildLoanView(loan, names, today);
    const next = view.nextInstallment!;

    expect(next.number).toBe(2);
    expect(next.principal).toBe(second!.principalDue);
    expect(next.principalDueBy).toBe(first!.principalDue + second!.principalDue);
    expect(next.payToday).toBe(631_625);

    const now = accrue(stateFrom(loan), compileTerms(t), today).state;
    const after = applyPayment(now, next.payToday).state;
    for (const installment of after.installments.slice(0, 2)) {
      expect(installment.principalPaid).toBe(installment.principalDue);
    }
  });
});

function stateFrom(loan: LoanRecord) {
  const { state } = openLoan(compileTerms(JSON.parse(loan.terms) as LoanTerms), D0);
  return state;
}

/** A stored loan as the engine left it, accrued to `state.accruedThrough`. */
function recordOf(state: LoanState, t: LoanTerms): LoanRecord {
  const { status, accruedThrough, ...balances } = balancesOf(state);
  return {
    ...loanFrom(t),
    ...balances,
    status,
    accruedThrough,
    installments: state.installments.map((i) => ({ ...i, id: `i-${i.number}`, settledAt: null })),
  };
}

describe('an installment loan on screen', () => {
  // ETB 9,000 in three installments due on days 30, 60 and 90.
  const t = terms({ principal: '9000.00', durationDays: 90, installmentCount: 3 });
  const compiled = compileTerms(t);
  const opened = openLoan(compiled, D0).state;
  const [due1, due2, due3] = opened.installments.map((i) => i.dueDay) as [number, number, number];

  it('shows each installment as paid, overdue, due today or upcoming', () => {
    // Installment 1 paid in part on day 10, nothing since; today installment 2 falls due.
    const day10 = accrue(opened, compiled, D0 + 10).state;
    const paid = applyPayment(day10, totalOutstanding(day10) - 900_000 + 100_000).state;
    const view = buildLoanView(recordOf(paid, t), names, due2);
    expect(view.installments.map((i) => [i.number, i.status, i.principalPaid])).toEqual([
      [1, 'OVERDUE', 100_000],
      [2, 'DUE_TODAY', 0],
      [3, 'UPCOMING', 0],
    ]);
    expect(view.daysPastDue).toBe(due2 - due1);
    expect(view.overduePrincipal).toBe(200_000);
  });

  // Overdue, with the next installment falling due the same day: what the
  // borrower is asked to pay "now" must cover today's installment too, or it
  // is late (and charged) tomorrow although they paid what they were shown.
  it('asks, when overdue, for the installment due today as well', () => {
    const view = buildLoanView(recordOf(opened, t), names, due2);
    expect(view.daysPastDue).toBe(30);
    const now = accrue(opened, compiled, due2).state;
    const after = applyPayment(now, view.amountDueNow).state;
    expect(after.installments.slice(0, 2).map((i) => i.principalDue - i.principalPaid)).toEqual([0, 0]);
    expect(delinquency(accrue(after, compiled, due2 + 1).state, due2 + 1).daysPastDue).toBe(0);
  });

  it('asks, when overdue, for what clears the arrears and no more', () => {
    const today = due1 + 5;
    const view = buildLoanView(recordOf(opened, t), names, today);
    const now = accrue(opened, compiled, today).state;
    expect(view.amountDueNow).toBe(300_000 + now.interest + now.fee + now.penalty + now.tax);
    const after = applyPayment(now, view.amountDueNow).state;
    expect(delinquency(after, today).daysPastDue).toBe(0);
    expect(after.installments.map((i) => i.principalDue - i.principalPaid)).toEqual([0, 300_000, 300_000]);
  });

  it('past maturity with everything missed: no next installment, everything is due now', () => {
    const today = due3 + 7;
    const view = buildLoanView(recordOf(opened, t), names, today);
    expect(view.nextInstallment).toBeNull();
    expect(view.amountDueNow).toBe(view.outstanding.total);
    expect(view.installments.every((i) => i.status === 'OVERDUE')).toBe(true);
    expect(view.daysPastDue).toBe(today - due1);
  });

  it('after an early payment, the next installment is the first one still owed', () => {
    const day5 = accrue(opened, compiled, D0 + 5).state;
    // Charges, installment 1 and half of installment 2.
    const paid = applyPayment(day5, totalOutstanding(day5) - 900_000 + 450_000).state;
    const view = buildLoanView(recordOf(paid, t), names, D0 + 6);
    expect(view.installments.map((i) => i.status)).toEqual(['PAID', 'UPCOMING', 'UPCOMING']);
    expect(view.nextInstallment).toMatchObject({ number: 2, principal: 150_000, principalDueBy: 150_000 });
  });

  // A loan paid off with an overpayment, then an earlier receipt reversed:
  // active again, with the overpayment still held. Nothing applies that credit
  // to the loan, so the amount shown must not count on it either.
  it('with an overpayment held, still asks for what settles the installment', () => {
    const day10 = accrue(opened, compiled, D0 + 10).state;
    const first = applyPayment(day10, 50_000);
    const day20 = accrue(first.state, compiled, D0 + 20).state;
    const payoff = applyPayment(day20, totalOutstanding(day20) + 2_000);
    expect(payoff.state.credit).toBe(2_000);
    const reopened = reversePayment(payoff.state, first.allocation);
    expect(reopened.status).toBe('ACTIVE');
    expect(reopened.credit).toBe(2_000);

    const view = buildLoanView(recordOf(reopened, t), names, D0 + 20);
    const next = view.nextInstallment!;
    // What is still paid covers installments 1 and 2; installment 3 is the one short.
    expect(next.number).toBe(3);
    const settled = applyPayment(reopened, next.payToday).state;
    for (const installment of settled.installments.filter((i) => i.number <= next.number)) {
      expect(installment.principalPaid).toBe(installment.principalDue);
    }
    expect(applyPayment(reopened, view.outstanding.total).state.status).toBe('PAID_OFF');
  });
});
