import { describe, expect, it } from 'vitest';
import { errorKindOf } from './error-codes';

describe('what kind of failure it was', () => {
  it('is the person offline only when nothing answered', () => {
    expect(errorKindOf('NETWORK_ERROR', 0)).toBe('network');
    expect(errorKindOf('TIMEOUT', 0)).toBe('network');
  });

  it('is the service down when the console answered that the backend could not be reached', () => {
    expect(errorKindOf('NETWORK_ERROR', 503)).toBe('unavailable');
    expect(errorKindOf('TIMEOUT', 504)).toBe('unavailable');
    expect(errorKindOf('SERVICE_UNAVAILABLE', 503)).toBe('unavailable');
  });

  it('keeps the other kinds', () => {
    expect(errorKindOf('VALIDATION_FAILED', 400)).toBe('validation');
    expect(errorKindOf('UNAUTHENTICATED', 401)).toBe('authentication');
    expect(errorKindOf('NOT_FOUND', 404)).toBe('not_found');
    expect(errorKindOf('RATE_LIMITED', 429)).toBe('rate_limit');
    expect(errorKindOf('SOMETHING_ELSE', 500)).toBe('unexpected');
  });
});
