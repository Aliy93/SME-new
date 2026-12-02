// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { mockApi, renderApp } from '@/testing/render';
import {
  PaymentWatcher,
  readPendingPayment,
  resetPaymentWatch,
  startPendingPayment,
  type PendingPayment,
} from './payment-watch';
import { useBorrowerLoans } from './use-borrower-app';

/** What the borrower owes on their first loan, as a screen other than the loan page shows it. */
function Owed() {
  const loans = useBorrowerLoans();
  const total = (loans.data as Array<{ outstanding: { total: number } }> | undefined)?.[0]
    ?.outstanding.total;
  return <p>owed {total ?? '…'}</p>;
}

const loans = (total: number) => [{ id: 'loan-1', outstanding: { total } }];
const STORAGE_KEY = 'lending-app.payment-in-flight';

const payment = (
  transactionId: string,
  overrides: Partial<PendingPayment> = {},
): Omit<PendingPayment, 'startedAt'> => ({
  transactionId,
  loanId: 'loan-1',
  amount: 331_625,
  currency: 'ETB',
  productName: 'Quick Advance 90',
  providerName: 'Nile Microcredit',
  loanNumber: 'LN-000184',
  installments: { from: 2, to: 2, of: 3 },
  until: Date.now() + 60_000,
  ...overrides,
});

/** The server's answers, one per check, the last repeated. */
function checks(...answers: string[]) {
  let n = 0;
  return {
    get count() {
      return n;
    },
    reply: () => {
      const status = answers[Math.min(n, answers.length - 1)]!;
      n += 1;
      return { status, loanId: 'loan-1', receiptNo: status === 'COMPLETED' ? 'RCP-9' : null };
    },
  };
}

const title = () => screen.getByRole('dialog').querySelector('h2')?.textContent;

describe('a wallet payment followed by the app’s frame', () => {
  afterEach(() => {
    cleanup();
    resetPaymentWatch();
  });

  it('is shown on a screen of its own, and every figure is read again when it lands', async () => {
    const server = checks('PENDING', 'COMPLETED');
    mockApi({
      'GET /api/app/loans': () => loans(server.count > 1 ? 50_000 : 100_000),
      'GET /api/app/payments/tx-1': server.reply,
    });
    renderApp(
      <>
        <Owed />
        <PaymentWatcher />
      </>,
    );
    expect(await screen.findByText('owed 100000')).toBeTruthy();

    act(() => void startPendingPayment(payment('tx-1')));
    const wait = await screen.findByRole('dialog', { name: 'Waiting for your wallet…' });
    expect(wait.textContent).toContain('Installment 2 of 3');
    // Written down, so a reload of the webview finds it.
    expect(readPendingPayment()?.transactionId).toBe('tx-1');

    expect(
      await screen.findByRole('dialog', { name: 'Payment received' }, { timeout: 6_000 }),
    ).toBeTruthy();
    expect(screen.getByRole('dialog').textContent).toContain('RCP-9');
    // Settled: nothing left to resume.
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
    act(() => screen.getByRole('button', { name: 'Done' }).click());
    expect(await screen.findByText('owed 50000')).toBeTruthy();
  }, 15_000);

  it('is picked up again when the app is loaded again', async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...payment('tx-2'), startedAt: Date.now() - 5_000 }),
    );
    mockApi({
      'GET /api/app/payments/tx-2': { status: 'COMPLETED', loanId: 'loan-1', receiptNo: 'RCP-2' },
    });
    renderApp(<PaymentWatcher />);
    const done = await screen.findByRole('dialog', { name: 'Payment received' });
    expect(done.textContent).toContain('LN-000184');
    expect(done.textContent).toContain('RCP-2');
  });

  it('is not picked up once its window has closed', async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        ...payment('tx-3'),
        until: Date.now() - 1,
        startedAt: Date.now() - 200_000,
      }),
    );
    const api = mockApi({});
    renderApp(<PaymentWatcher />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.calls).toHaveLength(0);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('holds a reported failure while a late confirmation can still win', async () => {
    const server = checks('FAILED', 'COMPLETED');
    mockApi({ 'GET /api/app/payments/tx-4': server.reply });
    renderApp(<PaymentWatcher />);
    act(() => void startPendingPayment(payment('tx-4')));
    await waitFor(() => expect(server.count).toBe(1));
    // The gateway gave up, but the screen still waits…
    expect(title()).toBe('Waiting for your wallet…');
    // …and the confirmation that follows is what the borrower is told.
    expect(
      await screen.findByRole('dialog', { name: 'Payment received' }, { timeout: 6_000 }),
    ).toBeTruthy();
  }, 15_000);

  it('says the payment failed once the failure outlasts the grace period', async () => {
    mockApi({ 'GET /api/app/payments/tx-5': checks('FAILED').reply });
    renderApp(<PaymentWatcher failureGraceMs={300} />);
    act(() => void startPendingPayment(payment('tx-5')));
    const failed = await screen.findByRole('dialog', { name: 'The payment did not go through' });
    expect(failed.textContent).toMatch(/If any money left your wallet/);
    act(() => screen.getByRole('button', { name: 'Try again' }).click());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stops waiting when the window closes with no answer', async () => {
    mockApi({ 'GET /api/app/payments/tx-6': checks('PENDING').reply });
    renderApp(<PaymentWatcher />);
    act(() => void startPendingPayment(payment('tx-6', { until: Date.now() + 800 })));
    const stopped = await screen.findByRole(
      'dialog',
      { name: 'Still waiting for the confirmation' },
      { timeout: 4_000 },
    );
    expect(stopped.textContent).toMatch(/it will still be applied/);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});

describe('the borrower app’s screens', () => {
  afterEach(() => cleanup());

  function Toggle() {
    const [shown, setShown] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setShown((s) => !s)}>
          toggle
        </button>
        {shown ? <Owed /> : null}
      </>
    );
  }

  it('read the server again on each visit, as gebeya-new’s pages do', async () => {
    const api = mockApi({ 'GET /api/app/loans': () => loans(100_000) });
    renderApp(<Toggle />);
    await screen.findByText('owed 100000');
    act(() => screen.getByRole('button', { name: 'toggle' }).click());
    act(() => screen.getByRole('button', { name: 'toggle' }).click());
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path === '/api/app/loans')).toHaveLength(2),
    );
  });
});
