// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp, setLocation } from '@/testing/render';
import { BorrowerLoanPage } from './loan-page';
import { PaymentWatcher, resetPaymentWatch } from './payment-watch';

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
      staffRepaymentPending: false,
      ...overrides,
    },
    repayments: [],
    pendingPayment,
  };
}

const count = (pattern: RegExp) => (document.body.textContent?.match(pattern) ?? []).length;

describe('the borrower’s loan page', () => {
  it('leads with what is overdue, as the home screen does, not the next installment', async () => {
    mockApi({ 'GET /api/app/loans/loan-1': detail() });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    expect(await screen.findByText('Overdue: pay now')).toBeTruthy();
    expect(screen.getByText(/3,316\.25 due now/)).toBeTruthy();
    // The overdue installment's principal, and every charge so far (the penalty among them).
    expect(
      screen.getByText(/3,000\.00 loan \+ .*316\.25 penalties, interest, fees and tax/),
    ).toBeTruthy();
    // The next installment's total, overdue principal in it, is not offered as the next payment.
    expect(count(/6,891\.25/g)).toBe(0);
    expect(screen.queryByText('Next payment')).toBeNull();
  });

  it('asks for the server’s amount to pay today while on track', async () => {
    mockApi({
      'GET /api/app/loans/loan-1': detail({
        daysPastDue: 0,
        overduePrincipal: 0,
        amountDueNow: 0,
        nextInstallment: {
          number: 1,
          dueDate: '2025-12-15',
          amount: 335_000,
          payToday: 331_625,
          principal: 300_000,
          principalDueBy: 300_000,
          charges: 35_000,
        },
      }),
    });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    expect(await screen.findByText('Next payment')).toBeTruthy();
    expect(screen.getByText(/3,350\.00 by/)).toBeTruthy();
    expect(screen.getByText(/3,316\.25 if you pay today/)).toBeTruthy();
    expect(screen.queryByText('Overdue: pay now')).toBeNull();
  });

  it('lists each installment’s own principal, so the schedule does not count overdue principal twice', async () => {
    mockApi({ 'GET /api/app/loans/loan-1': detail() });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    await screen.findByText(/3,316\.25 due now/);
    expect(screen.getByText(/3,000\.00 loan, plus charges/)).toBeTruthy();
    expect(screen.getAllByText(/3,000\.00 loan, plus interest to that date/)).toHaveLength(2);
  });

  // An overpayment is held for refund: no payment draws on it, so the amount
  // to pay is not said to be less by it.
  it('shows credit held on the loan as kept, apart from the amount to pay', async () => {
    mockApi({ 'GET /api/app/loans/loan-1': detail({ credit: 5_000 }) });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    expect(await screen.findByText(/50\.00 overpaid — kept for you/)).toBeTruthy();
    expect(screen.queryByText(/you overpaid before/)).toBeNull();
    expect(screen.getByText(/3,316\.25 due now/)).toBeTruthy();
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
    await screen.findByText(/3,316\.25 due now/);
    expect(screen.queryByText(/checking with the bank/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Repay this loan' })).toBeTruthy();
  });

  it('waits while a payment made at the bank is being recorded', async () => {
    setLocation('/loans/loan-1', 'pay=1');
    mockApi({ 'GET /api/app/loans/loan-1': detail({ staffRepaymentPending: true }) });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    expect(await screen.findByText(/payment you made at the bank is being recorded/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Repay this loan' })).toBeNull();
    // A Repay link opens no sheet either.
    expect(screen.queryByLabelText('Amount to pay')).toBeNull();
    setLocation('/');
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
    cleanup();
    setLocation('/');
    resetPaymentWatch();
  });
  const amountField = () => screen.getByLabelText('Amount to pay') as HTMLInputElement;
  const press = (...keys: string[]) =>
    keys.forEach((key) => fireEvent.click(screen.getByRole('button', { name: key })));
  /** The loan page in the app's frame, which raises the payment's own screen. */
  const renderInApp = () =>
    renderApp(
      <>
        <BorrowerLoanPage id="loan-1" />
        <PaymentWatcher />
      </>,
    );
  const started = (transactionId: string) => ({
    status: 'PENDING',
    transactionId,
    paymentToken: `token-${transactionId}`,
    expiresAt: new Date(Date.now() + 2 * 60_000).toISOString(),
    receiptNo: null,
  });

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

  it('says which installments the amount pays before it is paid', async () => {
    setLocation('/loans/loan-1', 'pay=1');
    mockApi({ 'GET /api/app/loans/loan-1': detail() });
    renderApp(<BorrowerLoanPage id="loan-1" />);
    await screen.findByLabelText('Amount to pay');
    // What is due now: the charges, then the overdue first installment's loan part.
    expect(screen.getByText('For installment 1 of 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Everything / }));
    expect(screen.getByText('For installments 1–3 of 3')).toBeTruthy();
    // Less than the charges: it still goes to the oldest open installment.
    press('5', '0', '0');
    expect(screen.getByText('For installment 1 of 3')).toBeTruthy();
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

  it('takes all of a balance under 1.00, and 1.00 at least of a larger one', async () => {
    const owing = (total: number) => ({
      'GET /api/app/loans/loan-1': detail({
        daysPastDue: 0,
        overduePrincipal: 0,
        amountDueNow: 0,
        nextInstallment: null,
        outstanding: { principal: total, interest: 0, fee: 0, penalty: 0, tax: 0, total },
      }),
    });
    const payable = (name: RegExp | string) =>
      !(screen.getByRole('button', { name }) as HTMLButtonElement).disabled;
    setLocation('/loans/loan-1', 'pay=1');
    mockApi(owing(40));
    renderApp(<BorrowerLoanPage id="loan-1" />);
    await screen.findByLabelText('Amount to pay');
    expect(amountField().value).toBe('0.40');
    expect(payable(/^Pay .*0\.40$/)).toBe(true);
    cleanup();

    setLocation('/loans/loan-1', 'pay=1');
    mockApi(owing(50_000));
    renderApp(<BorrowerLoanPage id="loan-1" />);
    await screen.findByLabelText('Amount to pay');
    press('0', '.', '9');
    expect(screen.getByText(/Enter an amount from 1\.00 up to .*500\.00/)).toBeTruthy();
    expect(payable('Pay')).toBe(false);
  });

  it('raises the waiting screen, and only then hands the token to the super app', async () => {
    setLocation('/loans/loan-1', 'pay=1');
    // The PIN prompt opens over whatever is on screen when the token arrives: it must be the wait.
    let onScreen = '';
    const postMessage = vi.fn(() => {
      onScreen = document.body.textContent ?? '';
    });
    vi.stubGlobal('myJsChannel', { postMessage });
    const api = mockApi({
      'GET /api/app/loans/loan-1': detail(),
      'POST /api/app/loans/loan-1/repay': started('tx-9'),
      'GET /api/app/payments/tx-9': { status: 'PENDING', loanId: 'loan-1', receiptNo: null },
    });
    renderInApp();
    fireEvent.click(await screen.findByRole('button', { name: /^Pay .*3,316\.25$/ }));
    const wait = await screen.findByRole('dialog', { name: 'Waiting for your wallet…' });
    await waitFor(() =>
      expect(postMessage).toHaveBeenCalledWith(JSON.stringify({ token: 'token-tx-9' })),
    );
    expect(onScreen).toContain('Waiting for your wallet…');
    // What is being paid, for which loan and which installment.
    expect(wait.textContent).toContain('Quick Advance 90 · Nile Microcredit');
    expect(wait.textContent).toContain('LN-000184');
    expect(wait.textContent).toContain('Installment 1 of 3');
    expect(wait.textContent).toMatch(/3,316\.25/);
    expect(api.calls.filter((c) => c.method === 'POST').map((c) => c.body)).toEqual([
      { amount: '3316.25' },
    ]);
    // The sheet has closed, and nothing dismisses the wait before there is an answer.
    expect(screen.queryByLabelText('Amount to pay')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });

  it('shows the payment received, with its receipt, and the loan read again', async () => {
    setLocation('/loans/loan-1', 'pay=1');
    vi.stubGlobal('myJsChannel', { postMessage: vi.fn() });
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
      'POST /api/app/loans/loan-1/repay': started('tx-7'),
      'GET /api/app/payments/tx-7': () => {
        checks += 1;
        return landed()
          ? { status: 'COMPLETED', loanId: 'loan-1', receiptNo: 'RCP-7' }
          : { status: 'PENDING', loanId: 'loan-1', receiptNo: null };
      },
    });
    renderInApp();
    fireEvent.click(await screen.findByRole('button', { name: /^Pay .*3,316\.25$/ }));
    const done = await screen.findByRole(
      'dialog',
      { name: 'Payment received' },
      { timeout: 6_000 },
    );
    expect(done.textContent).toContain('RCP-7');
    expect(done.textContent).toContain('Installment 1 of 3');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    // Back on the loan, the payment is listed: read again without a reload.
    await waitFor(() => expect(screen.getByRole('button', { name: /RCP-7/ })).toBeTruthy());
  }, 15_000);

  it('ends the wait at once when the wallet cannot be opened', async () => {
    setLocation('/loans/loan-1', 'pay=1');
    vi.stubGlobal('myJsChannel', undefined);
    mockApi({
      'GET /api/app/loans/loan-1': detail(),
      'POST /api/app/loans/loan-1/repay': started('tx-5'),
      'GET /api/app/payments/tx-5': { status: 'PENDING', loanId: 'loan-1', receiptNo: null },
    });
    renderInApp();
    fireEvent.click(await screen.findByRole('button', { name: /^Pay .*3,316\.25$/ }));
    const failed = await screen.findByRole('dialog', { name: 'The payment did not go through' });
    expect(failed.textContent).toMatch(/could not be opened, so nothing was taken/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
