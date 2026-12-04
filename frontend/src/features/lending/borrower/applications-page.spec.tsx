// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '@/shared/api';
import { mockApi, renderApp } from '@/testing/render';
import { BorrowerApplicationPage } from './applications-page';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

type Application = ApiSchemas['LendingBorrowerApplication'];
type Item = Application['checklist'][number];

const item = (name: string, overrides: Partial<Item>): Item => ({
  typeId: name,
  name,
  description: '',
  kind: 'FILE',
  requiresExpiry: false,
  providerName: null,
  status: 'PENDING',
  satisfied: false,
  approved: null,
  pending: { fileName: `${name}.pdf`, value: null, expiresOn: null, submittedAt: '2026-12-04T08:36:00Z' },
  rejected: null,
  ...overrides,
});

const waiting = (checklist: Item[]): Application => ({
  id: 'a-1',
  applicationNo: 'AP-000001',
  status: 'AWAITING_DOCUMENTS',
  productName: 'Business Loan 90',
  providerName: 'Abay Business Finance',
  requestedAmount: 3_000_000,
  approvedAmount: null,
  createdAt: '2026-12-04T08:36:00Z',
  lapsesAt: '2026-12-11T08:36:00Z',
  loanId: null,
  reviewNote: null,
  reviewHours: 4,
  documents: [],
  checklist,
});

describe('an application waiting for documents', () => {
  it('says the bank is checking while every document is with the reviewers', async () => {
    mockApi({
      'GET /api/app/applications/a-1': waiting([
        item('National ID', { status: 'APPROVED', satisfied: true, pending: null }),
        item('Trade licence', {}),
      ]),
    });
    renderApp(<BorrowerApplicationPage id="a-1" />);
    expect(await screen.findByText(/We are checking your documents/)).toBeTruthy();
    expect(screen.queryByText(/needs you/)).toBeNull();
  });

  it('asks the borrower to act once a document is turned back', async () => {
    mockApi({
      'GET /api/app/applications/a-1': waiting([
        item('National ID', { status: 'APPROVED', satisfied: true, pending: null }),
        item('Trade licence', {
          status: 'REJECTED',
          pending: null,
          rejected: { reason: 'The licence has expired.' },
        }),
      ]),
    });
    renderApp(<BorrowerApplicationPage id="a-1" />);
    expect(await screen.findByText(/A document below needs you: please send it again/)).toBeTruthy();
    expect(screen.queryByText(/We are checking your documents/)).toBeNull();
    expect(screen.getByText('The licence has expired.')).toBeTruthy();
  });
});

describe('the documents an application went with', () => {
  const withDocuments = (status: string, reviewNote: string | null = null): Application => ({
    ...waiting([]),
    status,
    reviewNote,
    documents: [
      { name: 'National ID', version: 1 },
      { name: 'Trade licence', version: 2 },
    ],
  });

  it('are what it was sent with while a loan officer reviews it', async () => {
    mockApi({ 'GET /api/app/applications/a-1': withDocuments('SUBMITTED') });
    renderApp(<BorrowerApplicationPage id="a-1" />);
    expect(await screen.findByText('Sent with: National ID, Trade licence')).toBeTruthy();
    expect(screen.queryByText(/Decided on/)).toBeNull();
  });

  it('are what it was decided on once decided', async () => {
    mockApi({
      'GET /api/app/applications/a-1': withDocuments('REJECTED', 'Turnover does not support it yet.'),
    });
    renderApp(<BorrowerApplicationPage id="a-1" />);
    expect(await screen.findByText('Decided on: National ID, Trade licence')).toBeTruthy();
    expect(screen.getByText('Turnover does not support it yet.')).toBeTruthy();
  });
});
