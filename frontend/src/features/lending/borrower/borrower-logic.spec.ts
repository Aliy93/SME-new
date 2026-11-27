import { describe, expect, it } from 'vitest';
import {
  inRange,
  isDueSoon,
  keypadInput,
  mostUrgentLoan,
  quickPicks,
  repaidSoFar,
  typedAmount,
} from './borrower-logic';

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

describe('the repayment keypad', () => {
  const keys = (start: string, pressed: string[], replace = false) =>
    pressed.reduce((text, key, i) => keypadInput(text, key, replace && i === 0), start);

  it('types an amount with at most two decimals', () => {
    expect(keys('', ['1', '2', '5', '0', '.', '5', '0', '9'])).toBe('1250.50');
    expect(keys('', ['.', '5'])).toBe('0.5');
    expect(keys('12.5', ['.'])).toBe('12.5');
  });

  it('drops leading zeros and stops at nine whole digits', () => {
    expect(keys('', ['0', '0', '7'])).toBe('7');
    expect(keys('999999999', ['9'])).toBe('999999999');
  });

  it('starts a new amount on the first digit after one was filled in', () => {
    expect(keys('3316.25', ['5', '0', '0'], true)).toBe('500');
    expect(keys('3316.25', ['.', '5'], true)).toBe('0.5');
  });

  it('edits a filled-in amount with the delete key', () => {
    expect(keys('3316.25', ['back', '9'], true)).toBe('3316.29');
    expect(keys('7', ['back', 'back'])).toBe('');
  });

  it('keeps what may stay of a typed or pasted amount', () => {
    expect(typedAmount('1,250.505')).toBe('1250.50');
    expect(typedAmount('ETB 300')).toBe('300');
    expect(typedAmount('1.2.3')).toBe('1.23');
  });
});

describe('what has been repaid on a loan', () => {
  it('counts every part paid, not only the principal', () => {
    expect(
      repaidSoFar({
        principalPaid: 300_000,
        interestPaid: 4_000,
        feePaid: 2_500,
        penaltyPaid: 1_000,
        taxPaid: 975,
        interestAccrued: 9_000,
        feeCharged: 2_500,
        penaltyAccrued: 1_000,
        taxAccrued: 1_725,
        writtenOff: 50_000,
      }),
    ).toBe(308_475);
  });
});
