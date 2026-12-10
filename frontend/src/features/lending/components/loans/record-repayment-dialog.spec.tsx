// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp } from '@/testing/render';
import { lp } from '../../permissions';
import { isoToday } from '../../lib/format';
import { RecordRepaymentDialog } from './record-repayment-dialog';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

/** The form of a loan that owes 500.00 today, and owed 480.00 on an earlier day. */
async function open() {
  const api = mockApi({
    'GET /api/lending/loans/loan-1/payment-date': {
      date: isoToday(-3),
      owed: 48_000,
      earliest: isoToday(-30),
    },
    'POST /api/lending/loans/loan-1/repayments': { approvalId: 'apr-1', status: 'PENDING' },
  });
  renderApp(<RecordRepaymentDialog loanId="loan-1" currency="ETB" owedToday={50_000} />, {
    permissions: [lp('repayments', 'create')],
  });
  fireEvent.click(screen.getByRole('button', { name: 'Record repayment' }));
  const dialog = within(await screen.findByRole('dialog'));
  const type = (label: RegExp, value: string) =>
    fireEvent.change(dialog.getByLabelText(label), { target: { value } });
  const send = () => dialog.getByRole('button', { name: /approval/i }) as HTMLButtonElement;
  return { api, dialog, type, send };
}

describe('recording a repayment', () => {
  it('takes everything the loan owes, and refuses a cent more', async () => {
    const { api, dialog, type, send } = await open();
    type(/^Amount/, '500.01');
    type(/reference/i, 'SLIP-1');
    expect(
      await dialog.findByText(/The loan owes .*500\.00 today\. A repayment cannot/),
    ).toBeTruthy();
    expect(send().disabled).toBe(true);
    type(/^Amount/, '500');
    await waitFor(() => expect(send().disabled).toBe(false));
    expect(dialog.queryByText(/A repayment cannot be more/)).toBeNull();
    fireEvent.click(send());
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'POST')?.body).toMatchObject({ amount: '500' }),
    );
  });

  it('is held to what the loan owed on the day it was paid', async () => {
    const { dialog, type, send } = await open();
    type(/^Amount/, '490');
    expect(send().disabled).toBe(false);
    type(/Paid on/, isoToday(-3));
    expect(await dialog.findByText(/The loan owed .*480\.00 on that day/)).toBeTruthy();
    expect(send().disabled).toBe(true);
  });
});
