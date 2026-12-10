// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp } from '@/testing/render';
import { ApplicationDetailPage } from './application-detail-page';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Application = ApiSchemas['LendingApplicationDetail'];

// AP-000013 of the demo: the score allows 150,000, the borrower already owes
// the provider 72,576, so 77,424 can be lent today.
const application: Application = {
  id: 'ap-13',
  applicationNo: 'AP-000013',
  status: 'PENDING_REVIEW',
  productId: 'eq90',
  productName: 'Equipment Loan 90',
  providerId: 'addis',
  providerName: 'Addis SME Finance',
  requestedAmount: 12_000_000,
  approvedAmount: null,
  eligibleAmount: 30_000_000,
  score: 92,
  requiresReview: true,
  disbursementAccount: '100010000007',
  createdAt: '2026-12-04T11:53:00.000Z',
  lapsesAt: null,
  loanId: null,
  reviewNote: null,
  reviewedAt: null,
  reviewedByName: null,
  answers: [],
  checklist: [],
  documentSnapshot: [],
  legacyDocuments: [],
  borrower: {
    id: 'b-7',
    fullName: 'Tewodros Assefa',
    phoneNumber: '0910000007',
    status: 'ACTIVE',
    isNpl: false,
  },
  now: {
    eligible: true,
    reason: 'Eligible',
    score: 70,
    maxScore: 100,
    minAmount: 1_000_000,
    maxAmount: 7_742_400,
    breakdown: [],
    limits: {
      productMax: 30_000_000,
      tierMax: 15_000_000,
      cyclePercent: null,
      cycleStage: null,
      ceiling: 15_000_000,
      outstandingWithProvider: 7_257_600,
    },
  },
  hold: null,
};

describe('an application waiting for review', () => {
  it('takes what is owed off the limit, and ends on what can be lent today', async () => {
    mockApi({ 'GET /api/lending/applications/ap-13': application });
    renderApp(<ApplicationDetailPage id="ap-13" />, { permissions: ['lending.applications:read'] });
    const limit = (await screen.findByText('Limit')).closest('dl')!;
    const lines = within(limit)
      .getAllByRole('term')
      .map((term) => `${term.textContent} ${term.nextElementSibling?.textContent}`);
    expect(lines.slice(-3)).toEqual([
      expect.stringMatching(/^Limit .*150,000\.00$/),
      expect.stringMatching(/^Less what is already owed to this provider .*72,576\.00$/),
      expect.stringMatching(/^Can be lent today .*77,424\.00$/),
    ]);
  });
});

describe('an application under review while disbursements are switched off', () => {
  it('offers no approval and says what to switch on; it can still be rejected', async () => {
    mockApi({
      'GET /api/lending/applications/ap-13': {
        ...application,
        status: 'SUBMITTED',
        now: { ...application.now!, eligible: false, reason: 'Loans are paused at the moment.' },
        hold: { code: 'DISBURSEMENTS_PAUSED', reason: 'Loans are paused.', available: null },
      } satisfies Application,
    });
    renderApp(<ApplicationDetailPage id="ap-13" />, {
      permissions: ['lending.applications:read', 'lending.applications:approve'],
    });
    expect(
      await screen.findByText(/switched off \(Settings › Lending\), so no application can be/),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
    expect(screen.getByRole('button', { name: /reject/i })).toBeTruthy();
  });
});

// AP-000019 of the UAT: every document approved, but the lender's fund cannot lend 2,000.
const stuck: Application = {
  ...application,
  id: 'ap-19',
  applicationNo: 'AP-000019',
  status: 'AWAITING_DOCUMENTS',
  providerName: 'Bee Bank',
  productName: 'Bee Product',
  requiresReview: false,
  requestedAmount: 200_000,
  lapsesAt: '2026-12-16T07:45:00.000Z',
  hold: {
    code: 'NOT_ENOUGH_FUNDS',
    reason: 'The provider does not have enough available funds for this loan right now.',
    available: 0,
  },
};

describe('an application waiting with every document approved', () => {
  const show = (data: Application) => {
    mockApi({ 'GET /api/lending/applications/ap-19': data });
    renderApp(<ApplicationDetailPage id="ap-19" />, { permissions: ['lending.applications:read'] });
  };

  it('says the lender’s fund holds it, with what the fund can lend', async () => {
    show(stuck);
    expect(
      await screen.findByText('Every document is approved, but it cannot move on yet'),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /^Bee Bank has .*0\.00 available to lend; this loan needs .*2,000\.00\. It moves on by itself once capital is added under Accounting\.$/,
      ),
    ).toBeTruthy();
  });

  it('does not show the fund’s figure to staff who may not see it', async () => {
    show({ ...stuck, hold: { ...stuck.hold!, available: null } });
    expect(
      await screen.findByText(/^Bee Bank does not have .*2,000\.00 available to lend\./),
    ).toBeTruthy();
    expect(screen.queryByText(/available to lend;/)).toBeNull();
  });

  it('says it closes at the next check, and why', async () => {
    show({
      ...stuck,
      hold: { code: 'CLOSES', reason: 'The cost of this loan changed.', available: null },
    });
    expect(await screen.findByText('It closes at the next check')).toBeTruthy();
    expect(
      screen.getByText(
        'The cost of this loan changed. The borrower is told by SMS and can apply again.',
      ),
    ).toBeTruthy();
  });

  it('says when new applications are paused', async () => {
    show({
      ...stuck,
      hold: {
        code: 'APPLICATIONS_PAUSED',
        reason: 'New applications are paused.',
        available: null,
      },
    });
    expect(
      await screen.findByText(/^New applications are paused \(Settings › Lending\)\./),
    ).toBeTruthy();
  });

  it('says when disbursements are switched off', async () => {
    show({
      ...stuck,
      hold: { code: 'DISBURSEMENTS_PAUSED', reason: 'Loans are paused.', available: null },
    });
    expect(
      await screen.findByText(/^Disbursements to core banking are switched off .* It moves on/),
    ).toBeTruthy();
  });

  it('says nothing more when nothing holds it', async () => {
    show({ ...stuck, hold: null });
    expect(await screen.findByText('Waiting for the borrower’s documents')).toBeTruthy();
    expect(screen.queryByText('Every document is approved, but it cannot move on yet')).toBeNull();
  });
});
