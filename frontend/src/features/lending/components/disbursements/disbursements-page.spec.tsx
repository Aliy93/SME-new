// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp } from '@/testing/render';
import { lp } from '../../permissions';
import { DisbursementsPage } from './disbursements-page';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Row = ApiSchemas['LendingDisbursementRow'];

const row = (over: Partial<Row> = {}): Row => ({
  id: 'a1',
  attemptNo: 1,
  status: 'UNCONFIRMED',
  amount: 180_041,
  creditAccount: '1000234567890',
  cbsReference: null,
  httpStatus: 422,
  errorMessage: 'Core banking refused the payout.',
  createdAt: '2026-12-01T08:00:00Z',
  completedAt: '2026-12-01T08:00:02Z',
  pendingApprovalId: null,
  loan: {
    id: 'l1',
    loanNumber: 'LN-000201',
    status: 'ACTIVE',
    providerName: 'Addis SME Finance',
    fundingAccountNo: '1000000000001',
    borrower: { fullName: 'Abebe Kebede', phoneNumber: '251911223344' },
  },
  ...over,
});

function open(rows: Row[]) {
  const api = mockApi({
    'GET /api/lending/disbursements': rows,
    'GET /api/lending/disbursements/counts': {
      counts: { UNCONFIRMED: rows.filter((r) => r.status === 'UNCONFIRMED').length },
      disbursementsEnabled: true,
    },
    'POST /api/lending/disbursements/a1/resolve': { approvalId: 'apr-1', status: 'PENDING' },
  });
  renderApp(<DisbursementsPage />, {
    permissions: [lp('disbursements', 'read'), lp('disbursements', 'update')],
  });
  return api;
}

describe('payouts the bank did not confirm', () => {
  it('are counted at the top, with what to do about them', async () => {
    open([row()]);
    expect(
      await screen.findByText(/1 loan was booked although core banking did not confirm the payout/),
    ).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Not confirmed/ })).toBeTruthy();
  });

  it('are reconciled: the money did not arrive, so the loan is reversed after approval', async () => {
    const api = open([row()]);
    fireEvent.click(await screen.findByRole('button', { name: 'Reconcile' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Reconcile the payout of LN-000201')).toBeTruthy();
    expect(within(dialog).getByText(/the loan is reversed with every charge/)).toBeTruthy();
    const outcome = within(dialog).getByRole('combobox');
    fireEvent.keyDown(outcome, { key: 'ArrowDown' });
    fireEvent.click(
      await screen.findByRole('option', {
        name: 'The money did not reach the borrower: reverse the loan',
      }),
    );
    // A reversal proves no transfer: no reference is asked for.
    expect(within(dialog).queryByLabelText(/Core banking reference/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/How you checked/), {
      target: { value: 'Not on the statement of 1 December' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Send for approval/ }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === '/api/lending/disbursements/a1/resolve')).toBe(true),
    );
    expect(api.calls.find((c) => c.path === '/api/lending/disbursements/a1/resolve')!.body).toEqual(
      {
        resolution: 'FAIL',
        note: 'Not on the statement of 1 December',
      },
    );
  });

  it('are confirmed only with the core banking reference', async () => {
    const api = open([row()]);
    fireEvent.click(await screen.findByRole('button', { name: 'Reconcile' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText(/Core banking reference/)).toBeNull();
    fireEvent.keyDown(within(dialog).getByRole('combobox'), { key: 'ArrowDown' });
    fireEvent.click(
      await screen.findByRole('option', { name: 'The money reached the borrower: keep the loan' }),
    );
    const reference = await within(dialog).findByLabelText(/Core banking reference/);
    fireEvent.change(within(dialog).getByLabelText(/How you checked/), {
      target: { value: 'On the statement of 1 December' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Send for approval/ }));
    expect(await within(dialog).findByText('This is required.')).toBeTruthy();
    expect(api.calls.some((c) => c.path === '/api/lending/disbursements/a1/resolve')).toBe(false);

    fireEvent.change(reference, { target: { value: 'FT26335ABC12' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Send for approval/ }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === '/api/lending/disbursements/a1/resolve')).toBe(true),
    );
    expect(api.calls.find((c) => c.path === '/api/lending/disbursements/a1/resolve')!.body).toEqual(
      { resolution: 'CONFIRM', reference: 'FT26335ABC12', note: 'On the statement of 1 December' },
    );
  });

  it('show a reconciliation already sent as awaiting approval, not as a second one to send', async () => {
    open([row({ pendingApprovalId: 'apr-9' })]);
    const waiting = await screen.findByRole('link', { name: /Awaiting approval/ });
    expect(waiting.getAttribute('href')).toBe('/approvals?id=apr-9');
    expect(screen.queryByRole('button', { name: 'Reconcile' })).toBeNull();
  });

  it('keep the older wording for a payout never answered and not booked', async () => {
    open([row({ status: 'UNKNOWN', loan: { ...row().loan, status: 'PENDING_DISBURSEMENT' } })]);
    fireEvent.click(await screen.findByRole('button', { name: 'Resolve' }));
    expect(await screen.findByText('Resolve LN-000201')).toBeTruthy();
  });
});
