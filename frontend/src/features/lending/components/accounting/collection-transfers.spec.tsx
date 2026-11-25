// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp } from '@/testing/render';
import { lp } from '../../permissions';
import type { UrlState } from '../../hooks/use-url-state';
import { CollectionTransfers } from './collection-transfers';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Position = ApiSchemas['LendingCollectionPosition'];

const position = (over: Partial<Position>): Position => ({
  component: 'FEE',
  available: 50_000,
  transferred: 10_000,
  pendingApprovalId: null,
  lastAccounts: { fromAccount: '1000000000001', toAccount: 'GL-4100' },
  ...over,
});
const url = {
  get: () => '',
  set: vi.fn(),
  filter: vi.fn(),
  page: 1,
  pageSize: 25,
} as unknown as UrlState;

function open(permissions: string[], positions: Position[]) {
  const api = mockApi({
    'GET /api/lending/accounting/transfers/positions': positions,
    'GET /api/lending/accounting/transfers': [],
    'POST /api/lending/accounting/transfers': { approvalId: 'apr-1', status: 'PENDING' },
  });
  renderApp(<CollectionTransfers providerId="p1" url={url} />, { permissions });
  return api;
}
const all = [lp('accounting', 'read'), lp('accounting', 'create')];

describe('the transfer register', () => {
  it('shows what is left to transfer and records a transfer from it', async () => {
    const api = open(all, [position({})]);
    expect(await screen.findByText('Collected, not transferred yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /record a transfer/i }));
    const dialog = await screen.findByRole('dialog');
    // The balance and the accounts used last are filled in.
    expect(within(dialog).getByDisplayValue('500.00')).toBeTruthy();
    expect(within(dialog).getByDisplayValue('GL-4100')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/bank reference/i), {
      target: { value: 'FT26330ABCDE' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /submit|save|send/i }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST')).toBe(true));
    expect(api.calls.find((c) => c.method === 'POST')!.body).toMatchObject({
      providerId: 'p1',
      component: 'FEE',
      amount: '500.00',
      reference: 'FT26330ABCDE',
      fromAccount: '1000000000001',
      toAccount: 'GL-4100',
    });
  });

  it('offers no second transfer while one waits, nor one of nothing', async () => {
    open(all, [
      position({ pendingApprovalId: 'apr-9' }),
      position({ component: 'PENALTY', available: 0, lastAccounts: null }),
    ]);
    expect(
      (await screen.findByText('A transfer is waiting for approval')).getAttribute('href'),
    ).toBe('/approvals?id=apr-9');
    const buttons = screen.getAllByRole<HTMLButtonElement>('button', {
      name: /record a transfer/i,
    });
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.disabled).toBe(true);
  });

  it('is read-only for those who only read the books', async () => {
    open([lp('accounting', 'read')], [position({})]);
    expect(await screen.findByText('Collected, not transferred yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /record a transfer/i })).toBeNull();
  });
});
