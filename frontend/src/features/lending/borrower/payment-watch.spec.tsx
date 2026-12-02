// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { mockApi, renderApp } from '@/testing/render';
import { PaymentWatcher, resetPaymentWatch, watchPayment } from './payment-watch';
import { useBorrowerLoans } from './use-borrower-app';

/** What the borrower owes on their first loan, as a screen other than the loan page shows it. */
function Owed() {
  const loans = useBorrowerLoans();
  const total = (loans.data as Array<{ outstanding: { total: number } }> | undefined)?.[0]
    ?.outstanding.total;
  return <p>owed {total ?? '…'}</p>;
}

const loans = (total: number) => [{ id: 'loan-1', outstanding: { total } }];
const STORAGE_KEY = 'lending-app.payments-in-flight';

/** The gateway's callback lands after the payment has been asked about `afterPolls` times. */
function gateway(afterPolls: number) {
  let polls = 0;
  let landed = false;
  return {
    get landed() {
      return landed;
    },
    status: () => {
      polls += 1;
      if (polls > afterPolls) landed = true;
      return { status: landed ? 'COMPLETED' : 'PENDING', loanId: 'loan-1', receiptNo: null };
    },
  };
}

describe('a wallet payment watched by the app’s frame', () => {
  afterEach(() => {
    cleanup();
    resetPaymentWatch();
  });

  it('reads the figures again when it lands, on whichever screen the borrower is', async () => {
    const gw = gateway(1);
    const api = mockApi({
      'GET /api/app/loans': () => loans(gw.landed ? 50_000 : 100_000),
      'GET /api/app/payments/tx-1': gw.status,
    });
    renderApp(
      <>
        <Owed />
        <PaymentWatcher />
      </>,
    );
    expect(await screen.findByText('owed 100000')).toBeTruthy();

    act(() => watchPayment('tx-1', Date.now() + 60_000));

    // No reload: the new balance arrives on its own once the payment is confirmed.
    expect(await screen.findByText('owed 50000', undefined, { timeout: 6_000 })).toBeTruthy();
    // Settled: no longer watched, here or after a reload.
    expect(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]')).toEqual([]);
    const polls = api.calls.filter((c) => c.path === '/api/app/payments/tx-1').length;
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(api.calls.filter((c) => c.path === '/api/app/payments/tx-1')).toHaveLength(polls);
  }, 15_000);

  it('keeps watching a payment after the page is loaded again', async () => {
    sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify([{ transactionId: 'tx-2', until: Date.now() + 60_000 }]),
    );
    const gw = gateway(1);
    mockApi({
      'GET /api/app/loans': () => loans(gw.landed ? 0 : 40_000),
      'GET /api/app/payments/tx-2': gw.status,
    });
    renderApp(
      <>
        <Owed />
        <PaymentWatcher />
      </>,
    );
    expect(await screen.findByText('owed 40000')).toBeTruthy();
    expect(await screen.findByText('owed 0', undefined, { timeout: 6_000 })).toBeTruthy();
  }, 15_000);

  it('lets a payment past its window go', async () => {
    const api = mockApi({ 'GET /api/app/payments/tx-3': { status: 'PENDING' } });
    renderApp(<PaymentWatcher />);
    act(() => watchPayment('tx-3', Date.now() - 1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.calls).toHaveLength(0);
    expect(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]')).toEqual([]);
  });
});

describe('the borrower app’s screens', () => {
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
