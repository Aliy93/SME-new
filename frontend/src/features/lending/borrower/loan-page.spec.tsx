// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp, setLocation } from '@/testing/render';
import { BorrowerLoanPage } from './loan-page';
import { resetPaymentWatch } from './payment-watch';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Detail = ApiSchemas['LendingBorrowerLoanDetail'];

const installment = (number: number, dueDate: string, status: string) => ({
  number,
  dueDate,
  principalDue: 300_000,
  principalPaid: 0,
  penaltyAccrued: 0,
  penaltyPaid: 0,
  status,
});

/**
 * ETB 9,000 in three installments, five days after the first fell due and
 * nothing paid: the figures the loan engine gives (loan-view.spec.ts).
 */
function detail(
  overrides: Partial<Detail['loan']> = {},
  pendingPayment: Detail['pendingPayment'] = null,
): Detail {
  const zero = 0;
  return {
    loan: {
      id: 'loan-1',
      loanNumber: 'LN-000184',
      status: 'ACTIVE',
      productName: 'Quick Advance 90',
      providerName: 'Nile Microcredit',
      currency: 'ETB',
      principal: 900_000,
      disbursementAccount: '1000234567890',
      disbursementDate: '2025-11-08',
      maturityDate: '2026-02-06',
      asOf: '2025-12-13',
      accruedThrough: '2025-12-12',
      outstanding: {
        principal: 900_000,
        interest: 17_500,
        fee: 2_500,
        penalty: 7_500,
        tax: 4_125,
        total: 931_625,
      },
      credit: 0,
      lifetime: {
        interestAccrued: zero,
        feeCharged: zero,
        penaltyAccrued: zero,
        taxAccrued: zero,
        principalPaid: zero,
        interestPaid: zero,
        feePaid: zero,
        penaltyPaid: zero,
        taxPaid: zero,
        writtenOff: zero,
      },
      daysPastDue: 5,
      overduePrincipal: 300_000,
      amountDueNow: 331_625,
      nextInstallment: {
        number: 2,
        dueDate: '2026-01-07',
        amount: 689_125,
        payToday: 631_625,
        principal: 300_000,
        principalDueBy: 600_000,
        charges: 89_125,
      },
      installments: [
        installment(1, '2025-12-08', 'OVERDUE'),
        installment(2, '2026-01-07', 'UPCOMING'),
        installment(3, '2026-02-06', 'UPCOMING'),
      ],
      terms: {},
      repaymentBehavior: null,
      createdAt: '2025-11-08T09:00:00Z',
      closedAt: null,
      payoutUnconfirmed: false,
      ...overrides,
    },
    repayments: [],
    pendingPayment,
  };
}

const count = (pattern: RegExp) => (document.body.textContent?.match(pattern) ?? []).length;

describe('the borrower’s loan page', () => {
  it('asks for the server’s amount to pay today, overdue principal included', async () => {
    mockApi({ 'GET /api/app/loans/loan-1': detail() });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    expect(await screen.findByText(/6,316\.25 if you pay today/)).toBeTruthy();
    // Once shown "3,316.25": this installment's principal and the charges, without the overdue 3,000.00.
    expect(count(/3,316\.25 if you pay today/)).toBe(0);
    expect(screen.getByText(/6,000\.00 loan \+ .*891\.25 interest, fees and tax/)).toBeTruthy();
  });

  it('lists each installment’s own principal, so the schedule does not count overdue principal twice', async () => {
    mockApi({ 'GET /api/app/loans/loan-1': detail() });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    await screen.findByText(/6,316\.25 if you pay today/);
    expect(screen.getByText(/3,000\.00 loan, plus charges/)).toBeTruthy();
    expect(screen.getAllByText(/3,000\.00 loan, plus interest to that date/)).toHaveLength(2);
    // The on-track total appears once: in Next payment.
    expect(count(/6,891\.25/g)).toBe(1);
  });

  it('takes credit held on the loan off the amount, and says so', async () => {
    mockApi({ 'GET /api/app/loans/loan-1': detail({ credit: 5_000 }) });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    expect(await screen.findByText(/less .*50\.00 you overpaid before/)).toBeTruthy();
  });

  it('says the bank is still checking a payout it did not confirm, and that nothing is owed if it did not arrive', async () => {
    mockApi({ 'GET /api/app/loans/loan-1': detail({ payoutUnconfirmed: true }) });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    expect(
      await screen.findByText(
        /checking with the bank that this money reached your account ending 7890/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/you will owe nothing/)).toBeTruthy();
    // Nothing is repaid until the bank confirms the money arrived.
    expect(screen.getByText(/You can repay once the bank confirms it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Repay this loan' })).toBeNull();
  });

  it('says nothing of the kind once the payout is confirmed', async () => {
    mockApi({ 'GET /api/app/loans/loan-1': detail() });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    await screen.findByText(/6,316\.25 if you pay today/);
    expect(screen.queryByText(/checking with the bank/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Repay this loan' })).toBeTruthy();
  });

  it('waits on a wallet payment still open on the loan instead of offering a new one', async () => {
    const expiresAt = new Date(Date.now() + 20 * 60_000).toISOString();
    mockApi({
      'GET /api/app/loans/loan-1': detail({}, { transactionId: 'tx-1', amount: 10_000, expiresAt }),
      'GET /api/app/payments/tx-1': { status: 'PENDING', loanId: 'loan-1', receiptNo: null },
    });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    expect(await screen.findByText(/waiting for your PIN until/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Pay$/ })).toBeNull();
  });
});

describe('repaying from the loan page', () => {
  afterEach(() => {
    setLocation('/');
    resetPaymentWatch();
  });
  const amountField = () => screen.getByLabelText('Amount to pay') as HTMLInputElement;
  const press = (...keys: string[]) =>
    keys.forEach((key) => fireEvent.click(screen.getByRole('button', { name: key })));

  it('opens the sheet from a Repay link, with what is due now filled in', async () => {
    setLocation('/loans/loan-1', 'pay=1');
    mockApi({ 'GET /api/app/loans/loan-1': detail() });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    await screen.findByLabelText('Amount to pay');
    expect(amountField().value).toBe('3316.25');
    expect(screen.getByRole('button', { name: /^Pay .*3,316\.25$/ })).toBeTruthy();
    // The first key starts a new amount, as on a calculator.
    press('5', '0', '0');
    expect(amountField().value).toBe('500');
    expect(screen.getByText(/Left after this payment: .*8,816\.25/)).toBeTruthy();
  });

  it('opens it from the bar at the bottom, and refuses more than is owed', async () => {
    mockApi({ 'GET /api/app/loans/loan-1': detail() });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    expect(screen.queryByLabelText('Amount to pay')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Repay this loan' }));
    await screen.findByLabelText('Amount to pay');
    fireEvent.click(screen.getByRole('button', { name: /^Everything / }));
    expect(amountField().value).toBe('9316.25');
    press('Delete the last digit', '9');
    expect(amountField().value).toBe('9316.29');
    expect(screen.getByText(/Enter an amount from 1\.00 up to .*9,316\.25/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Pay' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('starts a wallet payment, hands the token to the super app and follows it on the page', async () => {
    setLocation('/loans/loan-1', 'pay=1');
    const postMessage = vi.fn();
    vi.stubGlobal('myJsChannel', { postMessage });
    const expiresAt = new Date(Date.now() + 2 * 60_000).toISOString();
    const api = mockApi({
      'GET /api/app/loans/loan-1': detail(),
      'POST /api/app/loans/loan-1/repay': {
        status: 'PENDING',
        transactionId: 'tx-9',
        paymentToken: 'token-9',
        expiresAt,
        receiptNo: null,
      },
      'GET /api/app/payments/tx-9': { status: 'PENDING', loanId: 'loan-1', receiptNo: null },
    });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Pay .*3,316\.25$/ }));
    expect(await screen.findByText(/Paying .*3,316\.25 from your wallet/)).toBeTruthy();
    expect(postMessage).toHaveBeenCalledWith(JSON.stringify({ token: 'token-9' }));
    expect(api.calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([
      { amount: '3316.25' },
    ]);
    // The sheet has closed and the bar is gone: no second payment while this one waits.
    expect(screen.queryByLabelText('Amount to pay')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Repay this loan' })).toBeNull();
  });

  it('keeps checking after the customer stops waiting, and shows the payment when it lands', async () => {
    setLocation('/loans/loan-1', 'pay=1');
    vi.stubGlobal('myJsChannel', { postMessage: vi.fn() });
    const expiresAt = new Date(Date.now() + 2 * 60_000).toISOString();
    // The gateway's callback lands between the first and the second check.
    let checks = 0;
    const landed = () => checks > 1;
    const paid = {
      id: 'rp-7',
      receiptNo: 'RCP-7',
      amount: 331_625,
      valueDate: '2025-12-13',
      receivedAt: '2025-12-13T10:00:00Z',
      status: 'POSTED',
      channel: 'SUPERAPP',
      principal: 300_000,
      interest: 17_500,
      fee: 2_500,
      penalty: 7_500,
      tax: 4_125,
      excess: 0,
    };
    mockApi({
      'GET /api/app/loans/loan-1': () =>
        landed() ? { ...detail(), repayments: [paid] } : detail(),
      'POST /api/app/loans/loan-1/repay': {
        status: 'PENDING',
        transactionId: 'tx-7',
        paymentToken: 'token-7',
        expiresAt,
        receiptNo: null,
      },
      'GET /api/app/payments/tx-7': () => {
        checks += 1;
        return landed()
          ? { status: 'COMPLETED', loanId: 'loan-1', receiptNo: 'RCP-7' }
          : { status: 'PENDING', loanId: 'loan-1', receiptNo: null };
      },
    });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Pay .*3,316\.25$/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop waiting' }));
    expect(screen.getByText(/We stopped waiting/)).toBeTruthy();
    // The PIN is entered after all: the page says so and lists the payment, without a reload.
    expect(await screen.findByText('Payment received', undefined, { timeout: 6_000 })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText('RCP-7')).toHaveLength(2));
    expect(screen.queryByText(/We stopped waiting/)).toBeNull();
  }, 15_000);
});
