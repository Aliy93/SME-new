// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiFailure, mockApi, renderApp } from '@/testing/render';
import { StaffPage } from './staff-page';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

const person = (n: number) => ({
  id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
  username: `staff${n}`,
  fullName: `Staff Member ${n}`,
  email: `staff${n}@example.com`,
  roles: ['LOAN_OFFICER'],
  status: 'ACTIVE',
});
const people = Array.from({ length: 25 }, (_, i) => person(i + 1));

const open = (scopes: unknown) => {
  const api = mockApi({
    'GET /api/users': people,
    'GET /api/lending/staff-scopes': scopes,
    'GET /api/lending/staff-scopes/units': {
      branches: [],
      districts: [],
      providers: [{ id: 'p1', name: 'Nile Microcredit' }],
    },
  });
  renderApp(<StaffPage />, { permissions: ['users:read', 'users:update'] });
  return api;
};

describe('lending staff', () => {
  it('shows what each person on the page is confined to, the last one included', async () => {
    const api = open([
      {
        userId: person(25).id,
        providerId: 'p1',
        providerName: 'Nile Microcredit',
        units: [
          { kind: 'BRANCH', code: 'ADD01', name: 'Bole Branch' },
          { kind: 'DISTRICT', code: 'AM', name: 'Amhara' },
          { kind: 'BRANCH', code: 'HAW01', name: 'Hawassa Branch' },
        ],
      },
    ]);
    const last = (await screen.findByText('Staff Member 25')).closest('tr')!;
    expect(await within(last).findByText('Nile Microcredit')).toBeTruthy();
    expect(within(last).getByText('Bole Branch, Amhara (district) and 1 more')).toBeTruthy();
    const first = screen.getByText('Staff Member 1').closest('tr')!;
    expect(within(first).getByText('Every branch')).toBeTruthy();
    const asked = api.calls.find((c) => c.path === '/api/lending/staff-scopes')!;
    const ids = asked.query.get('userIds')!;
    expect(ids.split(',')).toHaveLength(25);
  });

  it('is read again by Refresh, for a limit set elsewhere since', async () => {
    const api = open([]);
    const row = (await screen.findByText('Staff Member 1')).closest('tr')!;
    expect(await within(row).findByText('Every branch')).toBeTruthy();
    const asked = () => api.calls.filter((c) => c.path === '/api/lending/staff-scopes').length;
    const before = asked();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(asked()).toBe(before + 1));
  });

  it('is not taken for unconfined, or changed, while that cannot be read', async () => {
    const api = open(new ApiFailure(503, 'SERVICE_UNAVAILABLE', 'down'));
    const row = (await screen.findByText('Staff Member 1')).closest('tr')!;
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === '/api/lending/staff-scopes')).toBe(true),
    );
    expect(within(row).queryByText('Every branch')).toBeNull();
    const button = within(row).getByRole<HTMLButtonElement>('button', { name: /branches of/ });
    expect(button.disabled).toBe(true);
  });

  it('offers the providers to choose from without asking the lending catalogue', async () => {
    const api = open([]);
    const row = (await screen.findByText('Staff Member 1')).closest('tr')!;
    const change = within(row).getByRole<HTMLButtonElement>('button', {
      name: 'Change the provider of Staff Member 1',
    });
    await waitFor(() => expect(change.disabled).toBe(false));
    fireEvent.click(change);
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyDown(within(dialog).getByRole('combobox'), { key: 'ArrowDown' });
    expect(await screen.findByRole('option', { name: 'Nile Microcredit' })).toBeTruthy();
    expect(api.calls.some((c) => c.path === '/api/lending/providers')).toBe(false);
  });
});
