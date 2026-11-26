// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, navigation, renderApp, setLocation } from '@/testing/render';
import { lp } from '../../permissions';
import { ReportsPage } from './reports-page';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Options = ApiSchemas['LendingReportOptions'];
type Loans = ApiSchemas['LendingLoanReport'];

const options = (over: Partial<Options> = {}): Options => ({
  businessDate: '2026-11-26',
  firstDay: '2026-03-14',
  providers: [{ id: 'p1', name: 'Lender One' }],
  everyBranch: true,
  branches: [
    { code: 'ADD01', name: 'Bole', district: 'AA', active: true },
    { code: 'ADD02', name: 'Piassa', district: 'AA', active: true },
  ],
  districts: [{ code: 'AA', name: 'Addis Ababa' }],
  ...over,
});

const figure = (amount: number, loans: number) => ({ amount, principal: amount, loans });
const movement = {
  disbursed: { amount: 1_000_000, loans: 4, borrowers: 3 },
  collected: {
    amount: 250_000,
    receipts: 5,
    principal: 200_000,
    interest: 30_000,
    fee: 15_000,
    penalty: 5_000,
    tax: 0,
    excess: 0,
  },
};
const book = { outstanding: figure(800_000, 4), overdue: figure(160_000, 1), npl: figure(0, 0) };
const cell = (loans: number, outstanding: number) => ({
  loans,
  principal: outstanding,
  outstanding,
});
const classes = {
  PASS: cell(3, 600_000),
  SPECIAL_MENTION: cell(1, 200_000),
  SUBSTANDARD: cell(0, 0),
  DOUBTFUL: cell(0, 0),
  LOSS: cell(0, 0),
};

const loans: Loans = {
  rows: [
    {
      loanId: 'l1',
      loanNumber: 'LN-000123',
      status: 'ACTIVE',
      standing: 'OVERDUE',
      classification: 'SPECIAL_MENTION',
      providerId: 'p1',
      provider: 'Lender One',
      product: 'Working capital',
      borrowerId: 'b1',
      borrowerName: 'Abebe Kebede',
      borrowerPhone: '251911000001',
      account: '1000001',
      disbursementDate: '2026-10-01',
      maturityDate: '2026-10-31',
      principalAmount: 1_000_000,
      principal: 200_000,
      interest: 1_000,
      fee: 0,
      penalty: 0,
      tax: 0,
      totalOutstanding: 201_000,
      overpayment: 0,
      daysPastDue: 26,
      interestAccrued: 4_000,
      feeCharged: 50_000,
      penaltyAccrued: 0,
      principalPaid: 800_000,
      writtenOff: 0,
      accruedThrough: '2026-11-26',
    },
  ],
  totals: {
    loans: 1,
    principalAmount: 1_000_000,
    principal: 200_000,
    interest: 1_000,
    fee: 0,
    penalty: 0,
    tax: 0,
    totalOutstanding: 201_000,
    credit: 0,
  },
  total: 1,
  page: 1,
  pageSize: 25,
};

function open(search: string, over: Partial<Options> = {}) {
  setLocation('/admin/reports', search);
  const api = mockApi({
    'GET /api/lending/reports/options': options(over),
    'GET /api/lending/reports/summary': { ...movement, book, accruedThrough: '2026-11-26' },
    'GET /api/lending/reports/overview': {
      ...movement,
      granularity: 'month',
      trend: [
        { period: '2026-10', disbursed: 600_000, collected: 100_000 },
        { period: '2026-11', disbursed: 400_000, collected: 150_000 },
      ],
      book,
      classification: { classes, total: cell(4, 800_000) },
      accruedThrough: '2026-11-26',
    },
    'GET /api/lending/reports/loans': loans,
    'GET /api/lending/reports/workbook': {
      filename: 'reports.xlsx',
      contentType: 'x',
      content: '',
      size: 0,
    },
  });
  renderApp(<ReportsPage />, { permissions: [lp('reports', 'read')] });
  return api;
}

const asked = (api: ReturnType<typeof mockApi>, path: string) =>
  api.calls.filter((c) => c.path === `/api/lending/reports/${path}`);

beforeEach(() => {
  navigation.replace.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the reports page', () => {
  it('opens on all time, from the first loan to the business date, with the overview’s figures', async () => {
    const api = open('');
    expect(await screen.findByText('Collections vs disbursements')).toBeTruthy();
    // 2,500.00 received against 10,000.00 lent.
    expect(screen.getByText('25.0%')).toBeTruthy();
    const call = asked(api, 'overview')[0]!;
    expect(call.query.get('from')).toBe('2026-03-14');
    expect(call.query.get('to')).toBe('2026-11-26');
    // The overview carries the headline figures itself.
    expect(asked(api, 'summary')).toHaveLength(0);
  });

  it('asks every report for the month chosen, the branch and the provider', async () => {
    const api = open('tab=loans&period=pickMonth&month=2026-10&unit=BRANCH:ADD01&providerId=p1');
    expect(await screen.findByText('LN-000123')).toBeTruthy();
    for (const path of ['loans', 'summary']) {
      const call = asked(api, path)[0]!;
      expect(call.query.get('from'), path).toBe('2026-10-01');
      expect(call.query.get('to'), path).toBe('2026-10-31');
      expect(call.query.get('unit'), path).toBe('BRANCH:ADD01');
      expect(call.query.get('providerId'), path).toBe('p1');
    }
  });

  it('lists loans with their standing and a totals row over every page, ordered by the server', async () => {
    open('tab=loans');
    const table = await screen.findByRole('table', { name: 'Loans' });
    await within(table).findByText('LN-000123');
    expect(within(table).getByText('Overdue')).toBeTruthy();
    const footer = table.querySelector('tfoot')!;
    expect(within(footer).getByText('Total · 1 loans')).toBeTruthy();
    fireEvent.click(within(table).getByRole('button', { name: /days past due/i }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalled());
    expect(String(navigation.replace.mock.calls.at(-1)![0])).toContain('sort=dpd%3Aasc');
  });

  it('offers the reports drawn from a provider’s accounts only to staff of every branch, with no branch chosen', async () => {
    open('');
    expect(await screen.findByRole('tab', { name: 'Fund utilization' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Income' })).toBeTruthy();
  });

  it('leaves them out for staff of some branches', async () => {
    open('', { everyBranch: false });
    expect(await screen.findByRole('tab', { name: 'Loans' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Fund utilization' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Income' })).toBeNull();
  });

  it('leaves them out once a branch is chosen', async () => {
    open('unit=DISTRICT:AA');
    expect(await screen.findByRole('tab', { name: 'Loans' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Income' })).toBeNull();
  });

  it('exports this tab’s reports as one workbook, with the view on screen', async () => {
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() }),
    );
    const api = open('tab=aging&period=month&q=abebe');
    fireEvent.click(await screen.findByRole('button', { name: 'Excel workbook' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'This tab only' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Export 3 reports' }));
    await waitFor(() => expect(asked(api, 'workbook')).toHaveLength(1));
    const call = asked(api, 'workbook')[0]!;
    expect(call.query.get('reports')).toBe('classification,aging,borrower-aging');
    expect(call.query.get('from')).toBe('2026-11-01');
    expect(call.query.get('q')).toBe('abebe');
  });
});
