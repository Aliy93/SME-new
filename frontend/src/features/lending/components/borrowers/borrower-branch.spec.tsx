// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp } from '@/testing/render';
import { BranchName, ChangeBranch } from './borrower-branch';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Branch = NonNullable<ApiSchemas['LendingBorrowerDetail']['branch']>;
const bole: Branch = { code: 'ADD01', name: 'Bole Branch', district: 'AA', source: 'CBS' };

function open(branch: Branch | null, scope: Record<string, unknown> = {}) {
  const api = mockApi({
    'GET /api/lending/staff-scopes/me': {
      userId: 'u-1',
      providerId: null,
      providerName: null,
      units: [],
      ...scope,
    },
    'PUT /api/lending/borrowers/b1/branch': null,
    'GET /api/options/refdata.branches': [],
  });
  renderApp(
    <>
      <BranchName branch={branch} />
      <ChangeBranch borrowerId="b1" branch={branch} />
    </>,
  );
  return api;
}

describe('the branch of a borrower', () => {
  it('says where it comes from', async () => {
    open(bole);
    expect(await screen.findByText('from core banking')).toBeTruthy();
    expect(screen.getByText(/Bole Branch/)).toBeTruthy();
  });

  it('may not be known', () => {
    open(null);
    expect(screen.getByText('Not known yet')).toBeTruthy();
  });

  it('set by staff can be handed back to core banking', async () => {
    const api = open({ ...bole, source: 'STAFF' });
    fireEvent.click(await screen.findByRole('button', { name: 'Change branch' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use the one from core banking' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.method === 'PUT')?.body).toEqual({ branchCode: null }),
    );
  });

  it('is not changed by staff of one provider or of some branches', async () => {
    for (const scope of [
      { providerId: 'p1', providerName: 'Nile' },
      { units: [{ kind: 'BRANCH', code: 'ADD01', name: 'Bole Branch' }] },
    ]) {
      const api = open(bole, scope);
      await waitFor(() => expect(api.calls.length).toBeGreaterThan(0));
      await Promise.resolve();
      expect(screen.queryByRole('button', { name: 'Change branch' })).toBeNull();
    }
  });
});
