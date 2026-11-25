import { describe, expect, it } from 'vitest';
import {
  backdatePayment,
  BackdatingError,
  chargeAgain,
  earliestValueDay,
  replayLoan,
  type LoanEvent,
} from './backdating.js';
import { accrue, applyPayment, openLoan, reversePayment, totalOutstanding, type LoanState } from './engine.js';
import { compileTerms, type CompiledTerms, type LoanTerms } from './terms.js';

const D0 = 20_000; // an arbitrary business day

function terms(overrides: Partial<LoanTerms> = {}): CompiledTerms {
  return compileTerms({
    version: 1,
    currency: 'ETB',
    productCode: 'T',
    productName: 'Test',
    principal: '10000.00',
    durationDays: 30,
    installmentCount: 1,
    serviceFee: { type: 'PERCENT', value: '2' },
    interest: { type: 'PERCENT_DAILY', value: '0.1', basis: 'SIMPLE', afterMaturity: false },
    penaltyRules: [{ fromDay: 1, toDay: null, type: 'PERCENT_PRINCIPAL', value: '0.5', frequency: 'DAILY' }],
    taxes: [{ name: 'VAT', ratePercent: '15', fee: true, interest: true, penalty: true }],
    ...overrides,
  });
}

/** The loan as the nightly job keeps it: one day at a time, payments on their own day. */
function lived(compiled: CompiledTerms, payments: Array<{ day: number; amount: number }>, toDay: number): LoanState {
  let state = openLoan(compiled, D0).state;
  for (let day = D0; day <= toDay; day += 1) {
    state = accrue(state, compiled, day).state;
    for (const p of payments.filter((x) => x.day === day)) state = applyPayment(state, p.amount).state;
  }
  return state;
}

const asEvents = (payments: Array<{ day: number; amount: number }>): LoanEvent[] =>
  payments.map((p) => ({ kind: 'PAYMENT', ...p }));

describe('a payment dated before the day it is recorded', () => {
  const compiled = terms();

  it('carries no charges for the days in between', () => {
    // Paid in full on day 10, recorded on day 13.
    const owedOnDay10 = totalOutstanding(lived(compiled, [], D0 + 10));
    const current = lived(compiled, [], D0 + 13);
    const result = backdatePayment(current, compiled, [], D0 + 10, owedOnDay10);
    expect(result.after.status).toBe('PAID_OFF');
    expect(totalOutstanding(result.after)).toBe(0);
    expect(result.allocation.excess).toBe(0);
    // Three days of interest at 0.1% of 10,000.00, and the tax on them.
    expect(result.giveBack).toEqual({ interest: 3_000, penalty: 0, tax: 450, installments: [] });
    expect(result.after.accruedThrough).toBe(D0 + 13);
  });

  it('gives back penalties charged on money the borrower had already paid', () => {
    const current = lived(compiled, [], D0 + 34);
    const owedOnMaturity = totalOutstanding(lived(compiled, [], D0 + 30));
    const result = backdatePayment(current, compiled, [], D0 + 30, owedOnMaturity);
    expect(result.after.status).toBe('PAID_OFF');
    expect(result.giveBack).toEqual({
      interest: 0,
      penalty: 4 * 5_000,
      tax: 4 * 750,
      installments: [{ number: 1, penalty: 4 * 5_000 }],
    });
    expect(result.after.maxDaysPastDue).toBe(0);
  });

  it('keeps charging what a partial payment leaves unpaid', () => {
    const current = lived(compiled, [], D0 + 20);
    const result = backdatePayment(current, compiled, [], D0 + 15, 500_000);
    expect(result.after).toEqual(lived(compiled, [{ day: D0 + 15, amount: 500_000 }], D0 + 20));
    expect(result.after.status).toBe('ACTIVE');
    expect(result.giveBack.interest).toBeGreaterThan(0);
  });

  it('holds what is left over as the borrower’s credit, beside what was held before', () => {
    const owed = totalOutstanding(lived(compiled, [], D0 + 5));
    const current = { ...lived(compiled, [], D0 + 6), credit: 700 };
    const result = backdatePayment(current, compiled, [], D0 + 5, owed + 1_000);
    expect(result.allocation.excess).toBe(1_000);
    expect(result.after.credit).toBe(1_700);
  });

  it('is never dated before the loan was paid out, or before its last payment', () => {
    const payments = [{ day: D0 + 8, amount: 100_000 }];
    const current = lived(compiled, payments, D0 + 12);
    expect(() => backdatePayment(current, compiled, asEvents(payments), D0 - 1, 1_000)).toThrow(BackdatingError);
    expect(() => backdatePayment(current, compiled, asEvents(payments), D0 + 7, 1_000)).toThrow(
      'before the loan’s last payment',
    );
    expect(earliestValueDay(current, asEvents(payments))).toBe(D0 + 8);
    expect(() => backdatePayment(current, compiled, asEvents(payments), D0 + 8, 1_000)).not.toThrow();
  });

  it('is refused when the history does not lead to the stored balances', () => {
    const current = lived(compiled, [], D0 + 12);
    const carriedOver = { ...current, interest: current.interest + 1, interestAccrued: current.interestAccrued + 1 };
    expect(() => backdatePayment(carriedOver, compiled, [], D0 + 10, 1_000)).toThrow('cannot be worked out');
    // A payment the history does not know of is the same thing.
    const paid = lived(compiled, [{ day: D0 + 5, amount: 50_000 }], D0 + 12);
    expect(() => backdatePayment(paid, compiled, [], D0 + 10, 1_000)).toThrow('cannot be worked out');
  });

  it('follows a payment that was reversed', () => {
    const before = lived(compiled, [], D0 + 5);
    const paid = applyPayment(before, 200_000);
    const reversed = reversePayment(accrue(paid.state, compiled, D0 + 7).state, paid.allocation);
    const current = accrue(reversed, compiled, D0 + 12).state;
    const events: LoanEvent[] = [
      { kind: 'PAYMENT', day: D0 + 5, amount: 200_000 },
      { kind: 'REVERSAL', day: D0 + 7, allocation: paid.allocation },
    ];
    expect(replayLoan(compiled, D0, events, D0 + 12)).toEqual(current);
    const result = backdatePayment(current, compiled, events, D0 + 9, 300_000);
    expect(result.after).toEqual(accrue(applyPayment(accrue(reversed, compiled, D0 + 9).state, 300_000).state, compiled, D0 + 12).state);
  });
});

describe('a back-dated payment that is reversed', () => {
  it('leaves the loan owing what it would have owed without it', () => {
    const compiled = terms();
    const current = lived(compiled, [], D0 + 34);
    const owed = totalOutstanding(lived(compiled, [], D0 + 30));
    const { after, allocation, giveBack } = backdatePayment(current, compiled, [], D0 + 30, owed);
    const restored = chargeAgain(reversePayment(after, allocation), giveBack);
    expect({ ...restored, maxDaysPastDue: 0 }).toEqual({ ...current, maxDaysPastDue: 0 });
  });
});

describe('back-dating in general', () => {
  /** A small seeded generator, so a failure can be repeated. */
  function random(seed: number) {
    let s = seed;
    return () => {
      s = (s * 1_664_525 + 1_013_904_223) % 4_294_967_296;
      return s / 4_294_967_296;
    };
  }

  it('always leaves the loan as if the payment had been recorded on its own day', () => {
    const next = random(42);
    const pick = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
    for (let round = 0; round < 200; round += 1) {
      const count = pick(1, 4);
      const compiled = terms({
        durationDays: 40,
        installmentCount: count,
        interest: {
          type: next() < 0.5 ? 'PERCENT_DAILY' : 'FIXED_DAILY',
          value: next() < 0.5 ? '0.13' : '7.5',
          basis: next() < 0.5 ? 'COMPOUND' : 'SIMPLE',
          afterMaturity: next() < 0.5,
        },
        penaltyRules: [
          { fromDay: 1, toDay: 10, type: 'PERCENT_BALANCE', value: '0.4', frequency: 'DAILY' },
          { fromDay: 3, toDay: null, type: 'FIXED', value: '12.35', frequency: 'ONCE' },
        ],
      });
      const today = D0 + pick(10, 70);
      const earlier: Array<{ day: number; amount: number }> = [];
      let last = D0;
      for (let i = pick(0, 2); i > 0; i -= 1) {
        last = pick(last, Math.min(today, last + 12));
        earlier.push({ day: last, amount: pick(1_000, 150_000) });
      }
      const current = lived(compiled, earlier, today);
      if (current.status !== 'ACTIVE') continue;
      const payment = { day: pick(last, today), amount: pick(1_000, 900_000) };
      const result = backdatePayment(current, compiled, asEvents(earlier), payment.day, payment.amount);
      const onTime = lived(compiled, [...earlier, payment], today);
      expect({ ...result.after, accruedThrough: 0 }).toEqual({ ...onTime, accruedThrough: 0 });

      // The books: what was charged, less what is given back, is what on-time recording would have charged.
      expect(result.giveBack.interest).toBeGreaterThanOrEqual(0);
      expect(result.giveBack.penalty).toBeGreaterThanOrEqual(0);
      expect(result.giveBack.tax).toBeGreaterThanOrEqual(0);
      const owed = totalOutstanding(current);
      const given = result.giveBack.interest + result.giveBack.penalty + result.giveBack.tax;
      const settled = payment.amount - result.allocation.excess;
      expect(owed - given - settled).toBe(totalOutstanding(result.after));
    }
  });
});
