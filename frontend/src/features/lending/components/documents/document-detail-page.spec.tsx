// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockApi, renderApp, setLocation } from '@/testing/render';
import { DocumentDetailPage } from './document-detail-page';
import { documentHref, documentOrigin } from './document-link';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

const version = (id: string, n: number) => ({
  id,
  borrowerId: 'b-1',
  version: n,
  status: 'APPROVED',
  value: 'ID-123',
  fileName: null,
  mimeType: null,
  sizeBytes: null,
  submittedAt: '2026-12-01T10:00:00Z',
  expiresOn: null,
  reviewedAt: null,
  reviewedByName: null,
  reviewNote: null,
});

const detail = {
  document: version('doc-2', 2),
  type: {
    name: 'National ID',
    providerName: null,
    description: 'Front side',
    requiresExpiry: false,
  },
  history: [version('doc-2', 2), version('doc-1', 1)],
  duplicates: [],
  duplicatesElsewhere: 0,
  scopeNote: null,
};

const arrow = () => screen.getByRole('link', { name: /^Back to/ });

describe('a borrower document’s back arrow', () => {
  afterEach(() => setLocation('/'));

  it('returns to the application it was opened from', async () => {
    setLocation('/admin/documents/doc-2', 'from=%2Fadmin%2Fapplications%2Fapp-10');
    mockApi({ 'GET /api/lending/documents/doc-2': detail });
    renderApp(<DocumentDetailPage id="doc-2" />);
    await screen.findByText(/National ID · v2/);
    expect(arrow().getAttribute('href')).toBe('/admin/applications/app-10');
    expect(arrow().getAttribute('aria-label')).toBe('Back to the application');
    // An older version keeps the way back.
    expect(screen.getByRole('link', { name: 'v1' }).getAttribute('href')).toBe(
      '/admin/documents/doc-1?from=%2Fadmin%2Fapplications%2Fapp-10',
    );
  });

  it('returns to the borrower it was opened from', async () => {
    setLocation('/admin/documents/doc-2', 'from=%2Fadmin%2Fborrowers%2Fb-1');
    mockApi({ 'GET /api/lending/documents/doc-2': detail });
    renderApp(<DocumentDetailPage id="doc-2" />);
    await screen.findByText(/National ID · v2/);
    expect(arrow().getAttribute('href')).toBe('/admin/borrowers/b-1');
    expect(arrow().getAttribute('aria-label')).toBe('Back to the borrower');
  });

  it('returns to the Documents list otherwise, and never to a page it was not meant for', async () => {
    setLocation(
      '/admin/documents/doc-2',
      'from=https%3A%2F%2Fevil.example%2Fadmin%2Fapplications%2Fx',
    );
    mockApi({ 'GET /api/lending/documents/doc-2': detail });
    renderApp(<DocumentDetailPage id="doc-2" />);
    await screen.findByText(/National ID · v2/);
    expect(arrow().getAttribute('href')).toBe('/admin/documents');
    expect(arrow().getAttribute('aria-label')).toBe('Back to documents');
    expect(screen.getByRole('link', { name: 'v1' }).getAttribute('href')).toBe(
      '/admin/documents/doc-1',
    );
  });
});

describe('document links', () => {
  it('carry the page they were opened from', () => {
    expect(documentHref('doc-1', '/admin/applications/app-10')).toBe(
      '/admin/documents/doc-1?from=%2Fadmin%2Fapplications%2Fapp-10',
    );
    expect(documentHref('doc-1')).toBe('/admin/documents/doc-1');
  });

  it('only go back to an application or a borrower', () => {
    expect(documentOrigin('/admin/applications/app-10')?.label).toBe('backToApplication');
    expect(documentOrigin('/admin/borrowers/b-1')?.label).toBe('backToBorrower');
    for (const from of [
      null,
      '',
      '//evil.example',
      '/admin/loans/l-1',
      '/admin/applications/a/../x',
    ]) {
      expect(documentOrigin(from)).toBeNull();
    }
  });
});
