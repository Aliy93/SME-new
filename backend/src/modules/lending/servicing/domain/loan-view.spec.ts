import { describe, expect, it } from 'vitest';
import { accrue, applyPayment, openLoan, totalOutstanding } from '#modules/lending/domain/engine.js';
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
});

function stateFrom(loan: LoanRecord) {
  const { state } = openLoan(compileTerms(JSON.parse(loan.terms) as LoanTerms), D0);
  return state;
}
