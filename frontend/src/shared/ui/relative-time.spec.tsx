// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RelativeTime } from './relative-time';

const T = new Date('2026-12-07T06:30:00Z').getTime();

describe('a relative time', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('reads a value that has just changed against the clock now, not the earlier one', () => {
    const view = render(<RelativeTime value={new Date(T - 10 * 60_000)} locale="en" />);
    expect(screen.getByRole('time').textContent).toBe('10 minutes ago');
    // A job runs a few seconds later, before the 30-second refresh.
    vi.setSystemTime(T + 5_000);
    view.rerender(<RelativeTime value={new Date(T + 5_000)} locale="en" />);
    expect(screen.getByRole('time').textContent).toBe('now');
  });

  it('still says when something is due', () => {
    render(<RelativeTime value={new Date(T + 2 * 3_600_000)} locale="en" />);
    expect(screen.getByRole('time').textContent).toBe('in 2 hours');
  });
});
