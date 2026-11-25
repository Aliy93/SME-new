// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp } from '@/testing/render';
import { lp } from '../../permissions';
import { Campaigns } from './campaigns';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Campaign = ApiSchemas['LendingSmsCampaign'];
const counts = { QUEUED: 0, SENDING: 0, SENT: 0, FAILED: 0, SKIPPED: 0, UNKNOWN: 0 };
const campaign = (over: Partial<Campaign>): Campaign => ({
  id: 'c1',
  name: 'Holiday hours',
  purpose: 'NOTICE',
  providerId: null,
  providerName: null,
  audience: { group: 'OPEN_LOAN', productId: null, days: null },
  bodyEn: 'Closed on Monday.',
  bodyAm: 'ሰኞ ዝግ ነው።',
  startOn: '2026-12-01',
  status: 'DRAFT',
  version: 1,
  createdBy: 'officer',
  approvedBy: null,
  approvedAt: null,
  completedAt: null,
  createdAt: '2026-11-25T08:00:00Z',
  counts,
  pendingApprovalId: null,
  ...over,
});
const area = (action: 'read' | 'create' | 'update') => lp('notifications.campaigns', action);
const all = [area('read'), area('create'), area('update')];

function open(permissions: string[], rows: Campaign[]) {
  const api = mockApi({
    'GET /api/lending/campaigns': rows,
    'GET /api/lending/staff-scopes/me': { providerId: null, providerName: null, units: [] },
    'POST /api/lending/campaigns/c1/submit': { approvalId: 'apr-1', status: 'PENDING' },
    'POST /api/lending/campaigns/c1/pause': null,
    'POST /api/lending/campaigns/preview': {
      recipients: 12,
      optedOut: 2,
      language: 'en',
      dailyLimit: 1000,
      days: 1,
      smsConfigured: true,
      english: { chars: 20, parts: 1, unicode: false },
      amharic: { chars: 20, parts: 1, unicode: true },
      sample: [{ name: 'Abebe', phone: '2519****22', message: 'Dear Abebe, closed on Monday.' }],
    },
  });
  renderApp(<Campaigns />, { permissions });
  return api;
}

describe('SMS campaigns', () => {
  it('send a draft for approval; nothing starts it directly', async () => {
    const api = open(all, [campaign({})]);
    fireEvent.click(await screen.findByRole('button', { name: 'Send Holiday hours for approval' }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === '/api/lending/campaigns/c1/submit')).toBe(true),
    );
    expect(screen.queryByRole('button', { name: /^start/i })).toBeNull();
  });

  it('cannot be changed or submitted while one waits for a checker', async () => {
    open(all, [campaign({ pendingApprovalId: 'apr-7' })]);
    expect((await screen.findByText('Waiting for approval')).getAttribute('href')).toBe(
      '/approvals?id=apr-7',
    );
    expect(screen.queryByRole('button', { name: /^Change/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /for approval/ })).toBeNull();
  });

  it('can be paused while sending, and show how far they are', async () => {
    const api = open(all, [
      campaign({ status: 'SENDING', counts: { ...counts, SENT: 40, QUEUED: 60 } }),
    ]);
    expect(await screen.findByText('40 of 100 sent')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pause Holiday hours' }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.path === '/api/lending/campaigns/c1/pause')).toBe(true),
    );
  });

  it('show who would get a message before it is saved', async () => {
    open(all, []);
    fireEvent.click(await screen.findByRole('button', { name: /new campaign/i }));
    const dialog = await screen.findByRole('dialog');
    const fill = (label: RegExp, value: string) =>
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
    fill(/^Name/, 'Holiday hours');
    fill(/^English/, 'Dear {name}, closed on Monday.');
    fill(/^Amharic/, 'ውድ {name}፣ ሰኞ ዝግ ነው።');
    fireEvent.click(within(dialog).getByRole('button', { name: /show who would get it/i }));
    expect(await within(dialog).findByText(/12 borrowers get it/)).toBeTruthy();
    expect(within(dialog).getByText(/2 asked for no offers/)).toBeTruthy();
    expect(within(dialog).getByText(/Dear Abebe/)).toBeTruthy();
  });

  it('are read-only without the right to make them', async () => {
    open([area('read')], [campaign({})]);
    expect(await screen.findByText('Holiday hours')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /new campaign/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /for approval|^Change|^Cancel/ })).toBeNull();
  });
});
