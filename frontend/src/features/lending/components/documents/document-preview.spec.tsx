// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiFailure, mockApi, renderApp } from '@/testing/render';
import { DocumentPreview } from './document-preview';

vi.mock('next/navigation', async () => (await import('@/testing/render')).nextNavigationModule());

const FILE = 'GET /api/lending/documents/doc-1/file';

describe('a document’s preview', () => {
  it('shows a photo in the page, and switches to its actual size', async () => {
    const api = mockApi({ [FILE]: 'png bytes' });
    renderApp(<DocumentPreview documentId="doc-1" mimeType="image/png" fileName="licence.png" />);
    const image = await screen.findByAltText('licence.png, as the borrower sent it');
    expect(image.getAttribute('src')).toMatch(/^blob:/);
    expect(api.calls.filter((c) => c.path === '/api/lending/documents/doc-1/file')).toHaveLength(1);

    const zoom = screen.getByRole('button', { name: /licence\.png/ });
    expect(zoom.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(zoom);
    expect(zoom.getAttribute('aria-pressed')).toBe('true');
  });

  it('leaves a PDF to the download, without fetching it', () => {
    const api = mockApi({});
    renderApp(
      <DocumentPreview documentId="doc-1" mimeType="application/pdf" fileName="licence.pdf" />,
    );
    expect(screen.getByText('A PDF is not shown here: download it to open it.')).toBeTruthy();
    expect(api.calls.some((c) => c.path.endsWith('/file'))).toBe(false);
  });

  it('says when the file cannot be loaded, and tries again on request', async () => {
    let fail = true;
    mockApi({
      [FILE]: () => (fail ? new ApiFailure(404, 'NOT_FOUND', 'Document not found.') : 'png bytes'),
    });
    renderApp(<DocumentPreview documentId="doc-1" mimeType="image/jpeg" fileName="id.jpg" />);
    expect(await screen.findByText(/The file could not be shown\./)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByAltText('id.jpg, as the borrower sent it')).toBeTruthy();
  });
});
