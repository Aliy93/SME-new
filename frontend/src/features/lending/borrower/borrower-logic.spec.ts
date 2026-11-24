import { describe, expect, it } from 'vitest';
import { inRange, isDueSoon, mostUrgentLoan, quickPicks } from './borrower-logic';

interface LoanFixture {
  id: string;
  status: string;
  daysPastDue: number;
  asOf: string;
  nextInstallment: {
    number: number;
    dueDate: string;
    amount: number;
    payToday: number;
    principal: number;
    principalDueBy: number;
    charges: number;
  } | null;
}

const loan = (
  id: string,
  overrides: { status?: string; daysPastDue?: number; dueDate?: string | null } = {},
): LoanFixture => ({
  id,
  status: overrides.status ?? 'ACTIVE',
  daysPastDue: overrides.daysPastDue ?? 0,
  asOf: '2026-11-24',
  nextInstallment:
    overrides.dueDate === null
      ? null
      : {
          number: 1,
          dueDate: overrides.dueDate ?? '2026-12-24',
          amount: 105_000,
          payToday: 102_500,
          principal: 100_000,
          principalDueBy: 100_000,
          charges: 5_000,
        },
});

describe('quick amounts on the apply page', () => {
  it('offers up to three round amounts inside the limits, below the maximum', () => {
    expect(quickPicks(50_000, 2_000_000)).toEqual([2_000, 5_000, 10_000]);
  });

  it('leaves the maximum to its own button', () => {
    expect(quickPicks(50_000, 100_000)).toEqual([500]);
  });

  it('offers none when no round amount fits', () => {
    expect(quickPicks(60_000, 90_000)).toEqual([]);
  });
});

describe('an amount within the product limits', () => {
  const limits = { minAmount: 50_000, maxAmount: 2_000_000 };

  it('accepts amounts as people type them, the limits included', () => {
    expect(inRange('1,000', limits)).toBe(true);
    expect(inRange('500', limits)).toBe(true);
    expect(inRange('20,000.00', limits)).toBe(true);
  });

  it('refuses amounts outside the limits, or no amount at all', () => {
    expect(inRange('499.99', limits)).toBe(false);
    expect(inRange('20000.01', limits)).toBe(false);
    expect(inRange('', limits)).toBe(false);
    expect(inRange('abc', limits)).toBe(false);
  });
});

describe('the loan that needs the borrower first', () => {
  it('is the most overdue one', () => {
    const loans = [
      loan('a', { daysPastDue: 5 }),
      loan('b', { daysPastDue: 12 }),
      loan('c', { dueDate: '2026-11-25' }),
    ];
    expect(mostUrgentLoan(loans)?.id).toBe('b');
  });

  it('is otherwise the one due soonest', () => {
    const loans = [loan('a', { dueDate: '2026-12-20' }), loan('b', { dueDate: '2026-11-28' })];
    expect(mostUrgentLoan(loans)?.id).toBe('b');
  });

  it('ignores loans that are not active', () => {
    expect(mostUrgentLoan([loan('a', { status: 'PAID_OFF', daysPastDue: 3 })])).toBeNull();
    expect(mostUrgentLoan([])).toBeNull();
  });
});

describe('the "Due" badge in the navigation', () => {
  it('shows when a loan is overdue or due within three days', () => {
    expect(isDueSoon([loan('a', { daysPastDue: 1 })])).toBe(true);
    expect(isDueSoon([loan('a', { dueDate: '2026-11-27' })])).toBe(true);
  });

  it('stays hidden otherwise', () => {
    expect(isDueSoon([loan('a', { dueDate: '2026-11-28' })])).toBe(false);
    expect(isDueSoon([loan('a', { dueDate: null })])).toBe(false);
    expect(isDueSoon([])).toBe(false);
  });
});
