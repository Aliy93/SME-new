// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiFailure, mockApi, renderApp, testUser } from '@/testing/render';
import { DashboardView } from './dashboard-view';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

const activity = [
  {
    id: 'e1',
    action: 'users.update',
    outcome: 'SUCCESS',
    actorUsername: 'admin',
    occurredAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'e2',
    action: 'auth.login',
    outcome: 'FAILURE',
    actorUsername: null,
    occurredAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'e3',
    action: 'roles.delete',
    outcome: 'DENIED',
    actorUsername: 'jdoe',
    occurredAt: '2026-01-01T00:00:00Z',
  },
];

describe('DashboardView', () => {
  it('greets the user and shows statistics, activity and the session', async () => {
    mockApi({
      'GET /api/dashboard': {
        userStats: { total: 48, active: 40, locked: 3, disabled: 5 },
        recentActivity: activity,
        sessionEndsAt: '2026-01-01T08:00:00Z',
      },
      'GET /api/approvals/summary': { inbox: 2, mine: 1 },
    });
    renderApp(<DashboardView />, {
      user: testUser([], {
        name: 'Ada Lovelace',
        branchCode: 'HQ',
        mfaEnabled: true,
        roles: ['ADMIN', 'AUDITOR'],
      }),
    });
    expect(await screen.findByText('48')).toBeTruthy();
    expect(screen.getAllByText(/Ada/).length).toBeGreaterThan(0);
    expect(screen.getByText('users.update')).toBeTruthy();
    expect(screen.getByText('DENIED')).toBeTruthy();
    expect(screen.getByText('@admin')).toBeTruthy();
    expect(screen.getByText('HQ')).toBeTruthy();
    expect(screen.getByText('AUDITOR')).toBeTruthy();
  });

  it('explains when activity is hidden or empty, and with no signed-in user', async () => {
    mockApi({
      'GET /api/dashboard': { userStats: null, recentActivity: null, sessionEndsAt: '' },
    });
    const view = renderApp(<DashboardView />, { user: null });
    expect(await screen.findByText(/permission|access/i)).toBeTruthy();
    view.unmount();

    mockApi({ 'GET /api/dashboard': { userStats: null, recentActivity: [], sessionEndsAt: '' } });
    renderApp(<DashboardView />);
    expect(await screen.findByText(/no recent|nothing|no activity/i)).toBeTruthy();
  });

  it('renders the highlights and insights when the flag is on', async () => {
    mockApi({
      'GET /api/dashboard': { userStats: null, recentActivity: [], sessionEndsAt: '' },
      'GET /api/approvals/summary': { inbox: 0, mine: 0 },
    });
    const { container } = renderApp(<DashboardView />, { flags: { dashboardInsights: true } });
    await waitFor(() => expect(container.querySelectorAll('svg').length).toBeGreaterThan(10), {
      timeout: 15_000,
    });
  });

  it('offers a retry when the dashboard fails to load', async () => {
    const api = mockApi({ 'GET /api/dashboard': new ApiFailure(400, 'BAD_REQUEST') });
    renderApp(<DashboardView />);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    const before = api.calls.length;
    fireEvent.click(retry);
    await waitFor(() => expect(api.calls.length).toBeGreaterThan(before));
  });
});
