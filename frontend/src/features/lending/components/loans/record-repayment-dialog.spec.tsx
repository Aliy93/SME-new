// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp } from '@/testing/render';
import { lp } from '../../permissions';
import { isoToday } from '../../lib/format';
import { RecordRepaymentDialog } from './record-repayment-dialog';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

/** The form of a loan that owes 500.00 today, and owed 480.00 on an earlier day. */
async function open(limits: Record<string, unknown> = {}) {
  const api = mockApi({
    'GET /api/lending/loans/loan-1/payment-date': {
      owed: 48_000,
      earliest: isoToday(-30),
      earliestReason: 'SETTING',
      latest: isoToday(),
      ...limits,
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
  const paidBy = async (source: string) => {
    fireEvent.keyDown(dialog.getByRole('combobox'), { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: source }));
  };
  const sent = () => api.calls.find((c) => c.method === 'POST')?.body;
  return { dialog, type, send, paidBy, sent };
}

describe('recording a repayment', () => {
  it('takes everything the loan owes, and refuses a cent more', async () => {
    const { dialog, type, send, paidBy, sent } = await open();
    await paidBy('Cash at a branch');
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
    await waitFor(() => expect(sent()).toMatchObject({ amount: '500', source: 'CASH' }));
  });

  it('asks how it was paid: nothing is taken for cash', async () => {
    const { dialog, type, send, sent } = await open();
    type(/^Amount/, '100');
    type(/reference/i, 'ABC123');
    fireEvent.click(send());
    expect(await dialog.findByText('Choose how it was paid.')).toBeTruthy();
    expect(sent()).toBeUndefined();
  });

  it("takes a bank transfer with the bank's FT reference only", async () => {
    const { dialog, type, send, paidBy, sent } = await open();
    await paidBy('Bank transfer');
    type(/^Amount/, '100');
    type(/reference/i, 'ABC123');
    fireEvent.click(send());
    await waitFor(() =>
      expect(dialog.getByLabelText(/reference/i).getAttribute('aria-invalid')).toBe('true'),
    );
    expect(sent()).toBeUndefined();
    type(/reference/i, 'FT26330ABC12');
    fireEvent.click(send());
    await waitFor(() =>
      expect(sent()).toMatchObject({ reference: 'FT26330ABC12', source: 'BANK_TRANSFER' }),
    );
  });

  it('says from which day a payment can be dated, and refuses an earlier one', async () => {
    const { dialog, type, send } = await open({
      owed: null,
      earliest: isoToday(-1),
      earliestReason: 'LAST_PAYMENT',
    });
    expect(await dialog.findByText(/the day of the loan’s last payment or reversal/)).toBeTruthy();
    expect(dialog.getByLabelText(/Paid on/).getAttribute('min')).toBe(isoToday(-1));
    type(/Paid on/, isoToday(-2));
    await waitFor(() => expect(send().disabled).toBe(true));
    expect(dialog.getByText(/the day of the loan’s last payment or reversal/)).toBeTruthy();
    expect(dialog.queryByText(/Charges since that day/)).toBeNull();
    type(/Paid on/, isoToday(-1));
    expect(await dialog.findByText(/Charges since that day/)).toBeTruthy();
    expect(send().disabled).toBe(false);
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
