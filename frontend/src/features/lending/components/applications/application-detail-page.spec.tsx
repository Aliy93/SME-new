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
