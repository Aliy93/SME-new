// @vitest-environment jsdom
import { act, screen } from '@testing-library/react';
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
  terms: null,
  accounts: [{ accountNumber: '1000234567890', accountName: 'Abebe Bekele' }],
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
