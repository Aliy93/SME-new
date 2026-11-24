import { describe, expect, it } from 'vitest';
import { cleanAmount, daysBetween, ethiopicDate, lastFour, parseAmount } from './borrower-format';

describe('Ethiopian dates', () => {
  // The same vectors as the backend's business-date.spec.ts: the app and the SMS agree.
  it('reads a calendar day in the Ethiopian calendar, with the era', () => {
    expect(ethiopicDate('2026-11-30')).toBe('21 ኅዳር 2019 ዓ.ም.');
    expect(ethiopicDate('2026-12-23')).toBe('14 ታኅሣሥ 2019 ዓ.ም.');
  });

  it('starts the year on Meskerem 1', () => {
    expect(ethiopicDate('2026-09-11')).toBe('1 መስከረም 2019 ዓ.ም.');
  });

  it('shows a dash for no date or a date it cannot read', () => {
    expect(ethiopicDate(null)).toBe('—');
    expect(ethiopicDate('')).toBe('—');
    expect(ethiopicDate('not-a-date')).toBe('—');
  });
});

describe('days between calendar days', () => {
  it('counts whole days, negative when the second day is earlier', () => {
    expect(daysBetween('2026-11-24', '2026-11-27')).toBe(3);
    expect(daysBetween('2026-11-24', '2026-11-24')).toBe(0);
    expect(daysBetween('2026-11-24', '2026-11-20')).toBe(-4);
    // Across the end of February in a non-leap year.
    expect(daysBetween('2027-02-27', '2027-03-01')).toBe(2);
  });
});

describe('amounts as typed', () => {
  it('drops the separators people type', () => {
    expect(cleanAmount(' 10,000 ')).toBe('10000');
    expect(parseAmount('1,250.50')).toBe(1250.5);
  });

  it('is not a number when empty or not a number at all', () => {
    expect(parseAmount('')).toBeNaN();
    expect(parseAmount('abc')).toBeNaN();
  });
});

describe('account numbers', () => {
  it('shows only the last four digits', () => {
    expect(lastFour('1000234567890')).toBe('••••7890');
    expect(lastFour(null)).toBe('—');
  });
});
