// @vitest-environment jsdom
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp } from '@/testing/render';
import { ApplyPage } from './apply-page';
import { BANK_CHECK_INTERVAL_MS } from './use-borrower-app';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Eligibility = ApiSchemas['LendingBorrowerEligibility'];

const answer = (overrides: Partial<Eligibility>): Eligibility => ({
  eligible: false,
  reason: 'We are checking your bank records.',
  reasonCode: 'BANK_CHECKING',
  reasonParams: {},
  product: { name: 'Quick Advance 90', requiresReview: false },
  minAmount: 50_000,
  maxAmount: 0,
  documents: [],
  documentsReady: true,
  documentsSent: true,
  reviewHours: 4,
  terms: null,
  accounts: [{ accountNumber: '1000234567890', accountName: 'Abebe Bekele', chosen: true }],
  ...overrides,
});
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('applying while the bank’s records are being read', () => {
  it('shows progress, then the offer, without the borrower doing anything', async () => {
    let current = answer({});
    const api = mockApi({ 'GET /api/app/products/p1/eligibility': () => current });
    renderApp(<ApplyPage id="p1" />);
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.getByText('Checking your bank records')).toBeTruthy();
    expect(screen.queryByText('You cannot apply for this now')).toBeNull();
    expect(screen.queryByLabelText(/amount/i)).toBeNull();

    await wait(BANK_CHECK_INTERVAL_MS + 100);
    expect(api.calls.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Checking your bank records')).toBeTruthy();

    current = answer({
      eligible: true,
      reasonCode: 'ELIGIBLE',
      reason: 'You are eligible.',
      maxAmount: 900_000,
    });
    await wait(BANK_CHECK_INTERVAL_MS + 100);
    expect(await screen.findByRole('textbox')).toBeTruthy();
    expect(screen.queryByText('Checking your bank records')).toBeNull();

    // The answer is there: it is not asked for again.
    const asked = api.calls.length;
    await wait(4 * BANK_CHECK_INTERVAL_MS);
    expect(api.calls.length).toBe(asked);
  });

  it('stops and says so when the bank cannot be reached', async () => {
    const api = mockApi({
      'GET /api/app/products/p1/eligibility': answer({ reasonCode: 'BANK_UNAVAILABLE' }),
    });
    renderApp(<ApplyPage id="p1" />);
    expect(await screen.findByText(/could not check your bank records/i)).toBeTruthy();
    expect(screen.queryByText('Checking your bank records')).toBeNull();
    const asked = api.calls.length;
    await wait(3 * BANK_CHECK_INTERVAL_MS);
    expect(api.calls.length).toBe(asked);
  });
});

describe('applying for a loan', () => {
  const quote: ApiSchemas['LendingQuote'] = {
    currency: 'ETB',
    disbursementDate: '2026-11-26',
    maturityDate: '2026-12-26',
    principal: 500_000,
    fee: 10_000,
    taxOnFee: 1_500,
    interest: 15_000,
    taxOnInterest: 2_250,
    totalRepayable: 528_750,
    penaltyRules: [],
    schedule: [{ number: 1, dueDate: '2026-12-26', principal: 500_000, amount: 528_750 }],
  };

  it('asks for the lender’s terms on the way, then confirms and applies', async () => {
    const api = mockApi({
      'GET /api/app/products/p1/eligibility': answer({
        eligible: true,
        reasonCode: 'ELIGIBLE',
        reason: 'You are eligible.',
        maxAmount: 900_000,
        terms: { id: 't-1', version: 2, content: 'Repay on time.', alreadyAccepted: false },
      }),
      'POST /api/app/products/p1/quote': quote,
      'POST /api/app/applications': {
        applicationId: 'a-1',
        applicationNo: 'APP-000123',
        status: 'DISBURSED',
        loanId: 'loan-1',
        disbursement: null,
      },
    });
    renderApp(<ApplyPage id="p1" />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: '5,000' } });
    await wait(500);
    // The cost of exactly this amount (a figure with its currency set apart), then the way on.
    expect(
      await screen.findByText(
        (_, el) => el?.tagName === 'SPAN' && el.textContent === 'ETB 5,287.50',
      ),
    ).toBeTruthy();
    const review = screen.getByRole('button', { name: 'Review and apply' }) as HTMLButtonElement;
    await vi.waitFor(() => expect(review.disabled).toBe(false));
    fireEvent.click(review);

    expect(await screen.findByText('Repay on time.')).toBeTruthy();
    const agree = screen.getByRole('button', { name: 'I agree' }) as HTMLButtonElement;
    expect(agree.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /I have read and accept/ }));
    fireEvent.click(agree);

    fireEvent.click(await screen.findByRole('button', { name: 'Apply now' }));
    expect(await screen.findByText('Your loan is on its way')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View the loan' }).getAttribute('href')).toBe(
      '/loans/loan-1',
    );
    expect(api.calls.find((c) => c.path === '/api/app/applications')?.body).toEqual({
      productId: 'p1',
      amount: '5000',
      accountNumber: '1000234567890',
      acceptedTermsId: 't-1',
    });
  });

  it('shows what each installment costs on its date, not only its principal', async () => {
    mockApi({
      'GET /api/app/products/p1/eligibility': answer({
        eligible: true,
        reasonCode: 'ELIGIBLE',
        reason: 'You are eligible.',
        maxAmount: 20_000_000,
      }),
      // 30,000 in three: the fee and its tax come with the first payment, and
      // interest runs on what is still owed.
      'POST /api/app/products/p1/quote': {
        ...quote,
        principal: 3_000_000,
        fee: 45_000,
        taxOnFee: 6_750,
        interest: 90_000,
        taxOnInterest: 13_500,
        totalRepayable: 3_155_250,
        maturityDate: '2027-03-04',
        schedule: [
          { number: 1, dueDate: '2027-01-03', principal: 1_000_000, amount: 1_103_500 },
          { number: 2, dueDate: '2027-02-02', principal: 1_000_000, amount: 1_034_500 },
          { number: 3, dueDate: '2027-03-04', principal: 1_000_000, amount: 1_017_250 },
        ],
      },
    });
    renderApp(<ApplyPage id="p1" />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: '30,000' } });
    await wait(500);
    const dates = await screen.findByRole('list', { name: 'Payment dates' });
    expect(within(dates).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('ETB 11,035.00'),
      expect.stringContaining('ETB 10,345.00'),
      expect.stringContaining('ETB 10,172.50'),
    ]);
    expect(screen.getByText('Paid on these dates. Paying earlier costs less interest.')).toBeTruthy();
  });

  const document = (status: 'MISSING' | 'PENDING'): Eligibility['documents'][number] => ({
    typeId: 'type-1',
    name: 'Trade licence',
    description: '',
    kind: 'FILE',
    requiresExpiry: false,
    providerName: null,
    status,
    satisfied: false,
    approved: null,
    pending:
      status === 'PENDING'
        ? {
            fileName: 'licence.pdf',
            value: null,
            expiresOn: null,
            submittedAt: '2026-11-30T08:00:00Z',
          }
        : null,
    rejected: null,
  });

  it('waits for documents that are not sent yet', async () => {
    mockApi({
      'GET /api/app/products/p1/eligibility': answer({
        eligible: true,
        reasonCode: 'ELIGIBLE',
        reason: 'You are eligible.',
        maxAmount: 900_000,
        documents: [document('MISSING')],
        documentsReady: false,
        documentsSent: false,
      }),
      'POST /api/app/products/p1/quote': quote,
    });
    renderApp(<ApplyPage id="p1" />);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: '5,000' } });
    await wait(500);
    expect(await screen.findByText('Send the documents above to apply.')).toBeTruthy();
    const review = screen.getByRole('button', { name: 'Review and apply' }) as HTMLButtonElement;
    expect(review.disabled).toBe(true);
  });

  it('applies while documents are being checked, and says the money waits for them', async () => {
    const api = mockApi({
      'GET /api/app/products/p1/eligibility': answer({
        eligible: true,
        reasonCode: 'ELIGIBLE',
        reason: 'You are eligible.',
        maxAmount: 900_000,
        documents: [document('PENDING')],
        documentsReady: false,
        documentsSent: true,
        reviewHours: 4,
      }),
      'POST /api/app/products/p1/quote': quote,
      'POST /api/app/applications': {
        applicationId: 'a-2',
        applicationNo: 'APP-000124',
        status: 'AWAITING_DOCUMENTS',
        loanId: null,
        disbursement: null,
      },
    });
    renderApp(<ApplyPage id="p1" />);
    expect(await screen.findByText(/Usually checked within 4 hours/)).toBeTruthy();
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: '5,000' } });
    await wait(500);
    expect(await screen.findByText('Once your documents are approved')).toBeTruthy();
    const review = screen.getByRole('button', { name: 'Review and apply' }) as HTMLButtonElement;
    await vi.waitFor(() => expect(review.disabled).toBe(false));
    fireEvent.click(review);

    expect(await screen.findByText(/We send the money as soon as they are approved/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply now' }));
    expect(await screen.findByText('Application saved')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View the application' }).getAttribute('href')).toBe(
      '/applications/a-2',
    );
    expect(api.calls.some((c) => c.path === '/api/app/applications')).toBe(true);
  });
});

describe('the account a loan is paid into', () => {
  const two = [
    { accountNumber: '100010000003', accountName: 'Dawit Haile — savings', chosen: false },
    { accountNumber: '200010000003', accountName: 'Dawit Haile — current', chosen: false },
  ];

  it('is chosen first when several accounts wait for a choice, then shown on the page', async () => {
    let accounts = two;
    const api = mockApi({
      'GET /api/app/products/p1/eligibility': () =>
        answer({
          eligible: true,
          reasonCode: 'ELIGIBLE',
          reason: 'You are eligible.',
          maxAmount: 900_000,
          accounts,
        }),
      'POST /api/app/accounts/chosen': ({ body }: { body: { accountNumber: string } }) => {
        accounts = two.map((a) => ({ ...a, chosen: a.accountNumber === body.accountNumber }));
        return accounts.map((a) => ({ ...a, source: 'CBS', verifiedAt: '2026-11-26T10:00:00Z' }));
      },
    });
    renderApp(<ApplyPage id="p1" />);
    const sheet = await screen.findByRole('dialog', { name: 'Choose your account' });
    expect(within(sheet).queryByRole('button', { name: 'Close' })).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: /200010000003/ }));
    await vi.waitFor(() =>
      expect(
        api.calls.find((c) => c.method === 'POST' && c.path === '/api/app/accounts/chosen')?.body,
      ).toEqual({
        accountNumber: '200010000003',
      }),
    );
    // The answer comes back with the choice: the page pays into it.
    expect(await screen.findByText('Dawit Haile — current')).toBeTruthy();
    expect(screen.getByText('••••0003')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
