// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/shared/errors/api-client-error';
import { renderApp } from '@/testing/render';
import { QueryError } from './query-error';

const failure = (code: string, status: number, message: string) =>
  new ApiClientError({
    code,
    status,
    message,
    correlationId: 'c0ffee00-0000-0000-0000-000000000000',
  });

describe('a failed load', () => {
  it('says plainly that a record does not exist, without a retry that cannot help', () => {
    renderApp(
      <QueryError error={failure('NOT_FOUND', 404, 'Loan not found.')} onRetry={vi.fn()} />,
    );
    expect(screen.getByText('Not found')).toBeTruthy();
    expect(screen.getByText('Loan not found.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText(/c0ffee00/)).toBeNull();
  });

  it('offers a retry, with the reference, for anything else', () => {
    renderApp(
      <QueryError
        error={failure('NETWORK_ERROR', 503, 'The service is unreachable.')}
        onRetry={vi.fn()}
      />,
    );
    expect(screen.getByText('Something went wrong')).toBeTruthy();
    expect(screen.getByText(/temporarily unavailable/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByText(/c0ffee00/)).toBeTruthy();
  });
});
