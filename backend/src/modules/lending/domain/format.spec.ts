import { describe, expect, it } from 'vitest';
import { phoneSearchTerm, smsAccount, timeAgo } from './format.js';

describe('phoneSearchTerm', () => {
  it('reads what is written as a phone number, whole or in part', () => {
    expect(phoneSearchTerm('0911 22 33 44')).toBe('251911223344');
    expect(phoneSearchTerm('+251 911-22')).toBe('25191122');
    expect(phoneSearchTerm('2233')).toBe('2233');
  });

  it('does not take the digits of a loan number or a name for one', () => {
    // "LN-0" read as 251 matched every borrower there is.
    expect(phoneSearchTerm('LN-0')).toBeNull();
    expect(phoneSearchTerm('AP-000013')).toBeNull();
    expect(phoneSearchTerm('Abebe 2')).toBeNull();
    expect(phoneSearchTerm('  ')).toBeNull();
  });
});

describe('smsAccount', () => {
  it('keeps only the last four digits, as the app shows an account', () => {
    expect(smsAccount('1000123456789')).toBe('****6789');
    expect(smsAccount(' 200012345678 ')).toBe('****5678');
  });

  it('gives nothing away from a short or missing number', () => {
    expect(smsAccount('1234')).toBe('****');
    expect(smsAccount('')).toBe('');
    expect(smsAccount(null)).toBe('');
    expect(smsAccount(undefined)).toBe('');
  });
});

describe('timeAgo', () => {
  const now = new Date('2026-09-17T12:00:00Z');
  const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);

  it('reads recent times the way a queue is scanned', () => {
    expect(timeAgo(ago(20), now)).toBe('just now');
    expect(timeAgo(ago(5 * 60), now)).toBe('5 min ago');
    expect(timeAgo(ago(3 * 3600), now)).toBe('3 h ago');
    expect(timeAgo(ago(30 * 3600), now)).toBe('yesterday');
    expect(timeAgo(ago(6 * 86400), now)).toBe('6 days ago');
  });

  it('falls back to the date for anything older than a month', () => {
    expect(timeAgo(ago(45 * 86400), now)).toMatch(/2026/);
    expect(timeAgo('not a date', now)).toBe('—');
  });
});
