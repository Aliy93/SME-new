// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp, setLocation } from '@/testing/render';
import { BorrowerHomePage } from './home-page';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Offer = ApiSchemas['LendingProviderCredit']['offers'][number];

const offer = (overrides: Partial<Offer>): Offer => ({
  id: 'o-1',
  name: 'Quick Advance 30',
  description: '',
  eligible: true,
  reason: 'You are eligible.',
  reasonCode: 'ELIGIBLE',
  reasonParams: {},
  available: 3_000_000,
  ceiling: 5_000_000,
  committed: 0,
  floor: 50_000,
  minAmount: 50_000,
  maxAmount: 5_000_000,
  durationDays: 30,
  installmentCount: 1,
  feeRule: { type: 'PERCENT', value: '2' },
  interestRule: { basis: 'SIMPLE', type: 'PERCENT_DAILY', value: '0.1' },
  interest: '0.1',
  serviceFee: '2',
  penalties: [],
  example: { amount: 100_000, totalRepayable: 105_000 },
  documentsNeeded: 0,
  documentsWaiting: 0,
  requiresReview: false,
  ...overrides,
});

type Account = { accountNumber: string; accountName: string | null; chosen: boolean };
const ONE: Account[] = [
  { accountNumber: '1000234567890', accountName: 'Abebe Bekele', chosen: true },
];

function stub(accounts: Account[] = ONE, more: Record<string, unknown> = {}) {
  return mockApi({
    'GET /api/app/branding': {
      name: 'SME Lending',
      logo: null,
      supportPhone: '8000',
      currency: 'ETB',
      testLoginEnabled: false,
    },
    'GET /api/app/me': {
      fullName: 'Abebe Bekele',
      isNpl: false,
      isTest: false,
      openLoans: 0,
      phoneNumber: '0911223344',
    },
    'GET /api/app/home': {
      providers: [
        {
          id: 'p-1',
          name: 'Nile Microcredit',
          colorHex: '#1D4ED8',
          icon: 'Landmark',
          openLoans: 0,
        },
        { id: 'p-2', name: 'Addis SME Finance', colorHex: '#FEB914', icon: 'Coins', openLoans: 0 },
      ],
      loans: [],
      pending: [],
      accounts,
    },
    'GET /api/app/providers/p-1/credit': {
      providerId: 'p-1',
      currency: 'ETB',
      maxLimit: 5_000_000,
      available: 3_000_000,
      committed: 2_000_000,
      offers: [
        offer({}),
        offer({
          id: 'o-2',
          name: 'Business Growth 90',
          eligible: false,
          reasonCode: 'LIMIT_REACHED',
          reason: 'Limit reached.',
          available: 0,
        }),
      ],
    },
    ...more,
  });
}

describe('the borrower’s home', () => {
  afterEach(() => setLocation('/'));

  it('shows the chosen lender’s limit and what is available, and hides them on request', async () => {
    stub();
    renderApp(<BorrowerHomePage />);
    const card = await screen.findByRole('region', { name: 'Your limit with Nile Microcredit' });
    expect(await within(card).findByText('ETB 50,000.00')).toBeTruthy();
    expect(within(card).getByText('ETB 30,000.00')).toBeTruthy();
    expect(within(card).getByText('••••7890')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Hide your limit' }));
    expect(within(card).queryByText('ETB 50,000.00')).toBeNull();
    expect(within(card).getByText('••••••')).toBeTruthy();
    expect(within(card).getByText('ETB 30,000.00')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Show your limit' }));
    expect(within(card).getByText('ETB 50,000.00')).toBeTruthy();
  });

  it('says which installment the next payment is for', async () => {
    const row = (number: number, dueDate: string, principalPaid: number, status: string) => ({
      number,
      dueDate,
      principalDue: 300_000,
      principalPaid,
      penaltyAccrued: 0,
      penaltyPaid: 0,
      status,
    });
    const zero = 0;
    stub(ONE, {
      'GET /api/app/home': {
        providers: [
          {
            id: 'p-1',
            name: 'Nile Microcredit',
            colorHex: '#1D4ED8',
            icon: 'Landmark',
            openLoans: 1,
          },
        ],
        pending: [],
        accounts: ONE,
        loans: [
          {
            id: 'loan-1',
            loanNumber: 'LN-000184',
            status: 'ACTIVE',
            productName: 'Quick Advance 90',
            providerName: 'Nile Microcredit',
            currency: 'ETB',
            principal: 900_000,
            asOf: '2025-12-13',
            daysPastDue: 0,
            amountDueNow: 0,
            overduePrincipal: 0,
            credit: 0,
            payoutUnconfirmed: false,
            staffRepaymentPending: false,
            outstanding: {
              principal: 600_000,
              interest: 0,
              fee: 0,
              penalty: 0,
              tax: 0,
              total: 600_000,
            },
            lifetime: {
              interestAccrued: zero,
              feeCharged: zero,
              penaltyAccrued: zero,
              taxAccrued: zero,
              principalPaid: 300_000,
              interestPaid: zero,
              feePaid: zero,
              penaltyPaid: zero,
              taxPaid: zero,
              writtenOff: zero,
            },
            nextInstallment: {
              number: 2,
              dueDate: '2026-01-07',
              amount: 325_000,
              payToday: 310_000,
              principal: 300_000,
              principalDueBy: 300_000,
              charges: 25_000,
            },
            installments: [
              row(1, '2025-12-08', 300_000, 'PAID'),
              row(2, '2026-01-07', 0, 'UPCOMING'),
              row(3, '2026-02-06', 0, 'UPCOMING'),
            ],
          },
        ],
      },
    });
    renderApp(<BorrowerHomePage />);
    const next = await screen.findByRole('region', { name: 'Next payment · Nile Microcredit' });
    expect(within(next).getByText(/Installment 2 of 3/)).toBeTruthy();
    expect(next.textContent).toMatch(/Installment 2 of 3 · by .* · Quick Advance 90/);
  });

  it('offers Apply on a plan the borrower qualifies for, and says why not on another', async () => {
    stub();
    renderApp(<BorrowerHomePage />);
    const open = await screen.findByRole('article', { name: 'Quick Advance 30' });
    expect(within(open).getByText('Up to ETB 30,000.00 available to you')).toBeTruthy();
    expect(within(open).getByRole('link', { name: 'Apply' }).getAttribute('href')).toBe(
      '/products/o-1?lender=p-1',
    );
    const closed = screen.getByRole('article', { name: 'Business Growth 90' });
    expect(within(closed).getByText(/You have reached your limit with this lender/)).toBeTruthy();
    expect(within(closed).queryByRole('link', { name: 'Apply' })).toBeNull();
    expect(
      (within(closed).getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('lists the lenders as choices, the chosen one pressed', async () => {
    stub();
    renderApp(<BorrowerHomePage />);
    const lenders = await screen.findByRole('group', { name: 'Lenders' });
    expect(
      within(lenders)
        .getByRole('button', { name: /Nile Microcredit/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      within(lenders)
        .getByRole('button', { name: /Addis SME Finance/ })
        .getAttribute('aria-pressed'),
    ).toBe('false');
  });
});

describe('the account in use, on the home screen', () => {
  afterEach(() => setLocation('/'));
  const TWO: Account[] = [
    { accountNumber: '100010000003', accountName: 'Dawit Haile — savings', chosen: false },
    { accountNumber: '200010000003', accountName: 'Dawit Haile — current', chosen: false },
  ];

  it('asks a borrower with several accounts to choose one, and does not let them skip it', async () => {
    const api = stub(TWO, {
      'POST /api/app/accounts/chosen': ({ body }: { body: { accountNumber: string } }) =>
        TWO.map((a) => ({
          ...a,
          chosen: a.accountNumber === body.accountNumber,
          source: 'CBS',
          verifiedAt: '2026-11-26T10:00:00Z',
        })),
    });
    renderApp(<BorrowerHomePage />);
    const sheet = await screen.findByRole('dialog', { name: 'Choose your account' });
    // No way out but choosing.
    expect(within(sheet).queryByRole('button', { name: 'Close' })).toBeNull();
    expect(within(sheet).getByText('0911 22 33 44')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: /200010000003/ }));
    await waitFor(() =>
      expect(
        api.calls.find((c) => c.method === 'POST' && c.path === '/api/app/accounts/chosen')?.body,
      ).toEqual({
        accountNumber: '200010000003',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows the account in use on the lender’s card, with the way to change it', async () => {
    stub();
    renderApp(<BorrowerHomePage />);
    const card = await screen.findByRole('region', { name: 'Your limit with Nile Microcredit' });
    expect(within(card).getByText('••••7890')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Change account' }));
    const sheet = await screen.findByRole('dialog', { name: 'Choose your account' });
    const inUse = within(sheet).getByRole('button', { name: /1000234567890/ });
    expect(inUse.getAttribute('aria-pressed')).toBe('true');
    expect(within(inUse).getByText('In use')).toBeTruthy();
    // Without a choice owed, the sheet can be closed.
    expect(within(sheet).getByRole('button', { name: 'Close' })).toBeTruthy();
  });
});
