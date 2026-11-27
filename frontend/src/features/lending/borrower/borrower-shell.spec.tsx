// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, setLocation } from '@/testing/render';
import { BorrowerShell } from './borrower-shell';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

const me = (isTest = false) => ({
  fullName: 'Abebe Bekele',
  isNpl: false,
  isTest,
  openLoans: 1,
  phoneNumber: '0911223344',
});

/** The fields of an open loan the frame reads (the "Due" badge). */
const home = (daysPastDue: number, dueDate = '2026-12-30') => ({
  providers: [],
  pending: [],
  accounts: [],
  loans: [
    {
      id: 'loan-1',
      status: 'ACTIVE',
      daysPastDue,
      asOf: '2026-11-26',
      nextInstallment: { number: 1, dueDate, amount: 100_000 },
    },
  ],
});

const frame = () =>
  renderApp(
    <BorrowerShell>
      <p>Screen</p>
    </BorrowerShell>,
  );

describe('the borrower app’s frame', () => {
  afterEach(() => setLocation('/'));

  it('shows the tab bar on a top-level screen, with Due on Loans when a loan is overdue', async () => {
    setLocation('/home');
    mockApi({ 'GET /api/app/me': me(), 'GET /api/app/home': home(3) });
    frame();
    const nav = screen.getByRole('navigation', { name: 'Lending app' });
    expect(within(nav).getByRole('link', { name: /Home/ }).getAttribute('aria-current')).toBe(
      'page',
    );
    const loans = within(nav).getByRole('link', { name: /Loans/ });
    expect(loans.getAttribute('aria-current')).toBeNull();
    expect(await within(loans).findByText('Due')).toBeTruthy();
  });

  it('leaves Due out when nothing falls due soon', async () => {
    setLocation('/loans');
    const api = mockApi({ 'GET /api/app/me': me(), 'GET /api/app/home': home(0) });
    frame();
    await vi.waitFor(() => expect(api.calls.some((c) => c.path === '/api/app/home')).toBe(true));
    const nav = screen.getByRole('navigation', { name: 'Lending app' });
    expect(within(nav).queryByText('Due')).toBeNull();
  });

  it('opens a loan, an application or a product full screen, without the tab bar', () => {
    for (const path of ['/loans/loan-1', '/applications/a-1', '/products/p-1']) {
      setLocation(path);
      mockApi({ 'GET /api/app/me': me(), 'GET /api/app/home': home(0) });
      const { unmount } = frame();
      expect(screen.getByText('Screen')).toBeTruthy();
      expect(screen.queryByRole('navigation')).toBeNull();
      unmount();
    }
  });

  it('says when the session is a test one', async () => {
    setLocation('/home');
    mockApi({ 'GET /api/app/me': me(true), 'GET /api/app/home': home(0) });
    frame();
    expect(await screen.findByText(/Test session/)).toBeTruthy();
  });
});
