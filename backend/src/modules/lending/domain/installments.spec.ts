import { describe, expect, it } from 'vitest';
import { backdatePayment, replayLoan, type LoanEvent } from './backdating.js';
import {
  accrue,
  applyPayment,
  buildSchedule,
  delinquency,
  openLoan,
  repaymentBehavior,
  reversePayment,
  totalOutstanding,
  writeOff,
  type LoanState,
  type PaymentAllocation,
} from './engine.js';
import { compileTerms, type CompiledTerms, type LoanTerms, type PenaltyRule } from './terms.js';

// Installment loans end to end in the engine: paid on time, early, late, in
// part, not at all; several installments overdue at once; a payment on the day
// one installment falls due while another is already overdue. Every figure
// below is worked out by hand from the product in `product()`.

const D0 = 20_000; // an arbitrary business day

/**
 * ETB 12,000 over 90 days in three installments of 4,000 (due days 30, 60, 90).
 * Fee ETB 120, interest 0.05% a day on the principal outstanding (ETB 6.00 a
 * day at the start), VAT 15% on fee, interest and penalty. Late: ETB 50 once on
 * the first day past due, then 0.5% a day of the installment's unpaid principal
 * (ETB 20.00 a day on a whole installment).
 */
function product(overrides: Partial<LoanTerms> = {}): CompiledTerms {
  return compileTerms({
    version: 1,
    currency: 'ETB',
    productCode: 'SME90',
    productName: 'SME 90',
    principal: '12000.00',
    durationDays: 90,
    installmentCount: 3,
    serviceFee: { type: 'FIXED', value: '120' },
    interest: { type: 'PERCENT_DAILY', value: '0.05', basis: 'SIMPLE', afterMaturity: false },
    penaltyRules: [
      { fromDay: 1, toDay: 1, type: 'FIXED', value: '50', frequency: 'ONCE' },
      { fromDay: 1, toDay: null, type: 'PERCENT_PRINCIPAL', value: '0.5', frequency: 'DAILY' },
    ],
    taxes: [{ name: 'VAT', ratePercent: '15', fee: true, interest: true, penalty: true }],
    ...overrides,
  });
}

const T = product();
const DUE = [D0 + 30, D0 + 60, D0 + 90] as const;

/** The loan accrued to `day` (the start of that day) and paid `amount` then. */
function payOn(state: LoanState, terms: CompiledTerms, day: number, amount: number) {
  return applyPayment(accrue(state, terms, day).state, amount);
}

const at = (state: LoanState, terms: CompiledTerms, day: number) => accrue(state, terms, day).state;
const charges = (s: LoanState) => s.interest + s.fee + s.penalty + s.tax;
const unpaid = (s: LoanState) => s.installments.map((i) => i.principalDue - i.principalPaid);
const penaltyOwed = (s: LoanState) => s.installments.map((i) => i.penaltyAccrued - i.penaltyPaid);

describe('an installment schedule', () => {
  it('splits ETB 12,000 into three equal installments due every 30 days, the last at maturity', () => {
    const { state } = openLoan(T, D0);
    expect(state.installments.map((i) => [i.dueDay - D0, i.principalDue])).toEqual([
      [30, 400_000],
      [60, 400_000],
      [90, 400_000],
    ]);
    expect(state.maturityDay).toBe(DUE[2]);
  });

  it('puts the santim left over on the last installment', () => {
    expect(buildSchedule(1_000_000, D0, 90, 3).map((l) => l.principalDue)).toEqual([333_333, 333_333, 333_334]);
  });

  it('never gives two installments the same due date, for any term and count the product form accepts', () => {
    const wrong: string[] = [];
    for (let duration = 1; duration <= 400; duration += 1) {
      for (let count = 1; count <= Math.min(duration, 120); count += 1) {
        const lines = buildSchedule(1_000_000, D0, duration, count);
        const increasing = lines.every((l, n) => n === 0 || l.dueDay > lines[n - 1]!.dueDay);
        const ok =
          lines.length === count &&
          increasing &&
          lines[0]!.dueDay > D0 &&
          lines.at(-1)!.dueDay === D0 + duration &&
          lines.reduce((sum, l) => sum + l.principalDue, 0) === 1_000_000;
        if (!ok) wrong.push(`${duration} days / ${count}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('installments paid on their due dates', () => {
  it('charge no penalty, and pay off exactly the principal and the charges for the days it ran', () => {
    let state = openLoan(T, D0).state;
    const paid: number[] = [];
    for (const due of DUE) {
      state = at(state, T, due);
      // What is owed for this installment on its due day: its principal and every charge so far.
      const amount = state.installments.find((i) => i.dueDay === due)!.principalDue + charges(state);
      paid.push(amount);
      state = applyPayment(state, amount).state;
      expect(delinquency(state, due).daysPastDue).toBe(0);
    }
    // Day 30: fee 120 + 18 VAT, 30 days at 6.00 + 15% VAT. Day 60: 30 days at 4.00. Day 90: at 2.00.
    expect(paid).toEqual([400_000 + 13_800 + 20_700, 400_000 + 13_800, 400_000 + 6_900]);
    expect(state.status).toBe('PAID_OFF');
    expect(state.penaltyAccrued).toBe(0);
    expect(state.interestAccrued).toBe(18_000 + 12_000 + 6_000);
    expect(state.maxDaysPastDue).toBe(0);
    expect(repaymentBehavior(state, DUE[2])).toBe('ON_TIME');
  });
});

describe('a payment before the due date', () => {
  it('in part: pays the charges, then part of installment 1, and only the rest is charged late', () => {
    // Day 20: fee 120 + 18 VAT, interest 20 × 6.00 + 18 VAT = 276.00 of charges, then 1,000.00 of principal.
    const early = payOn(openLoan(T, D0).state, T, D0 + 20, 27_600 + 100_000);
    expect(early.allocation).toMatchObject({ fee: 12_000, interest: 12_000, tax: 1_800 + 1_800, principal: 100_000 });
    expect(early.allocation.installments).toEqual([{ number: 1, principal: 100_000, penalty: 0 }]);
    expect(unpaid(early.state)).toEqual([300_000, 400_000, 400_000]);

    // Nothing more by the due date: three days late on the 3,000.00 left.
    const late = at(early.state, T, DUE[0] + 3);
    expect(late.installments[0]!.penaltyAccrued).toBe(5_000 + 3 * 1_500);
    expect(late.installments.slice(1).map((i) => i.penaltyAccrued)).toEqual([0, 0]);
    expect(delinquency(late, DUE[0] + 3)).toEqual({ daysPastDue: 3, overduePrincipal: 300_000, overdueInstallments: 1 });
  });

  it('beyond the installment: the rest goes to the next one, and less interest is charged from the next day', () => {
    const day10 = at(openLoan(T, D0).state, T, D0 + 10);
    // Charges 120 + 18 + 60 + 9 = 207.00, then 6,000.00: installment 1 and half of installment 2.
    const { state, allocation } = applyPayment(day10, 20_700 + 600_000);
    expect(allocation.installments).toEqual([
      { number: 1, principal: 400_000, penalty: 0 },
      { number: 2, principal: 200_000, penalty: 0 },
    ]);
    expect(accrue(state, T, D0 + 11).interest).toBe(300); // 0.05% of the 6,000.00 left
    // On installment 1's due date nothing is overdue, whatever interest has built up since.
    const onDue1 = at(state, T, DUE[0] + 1);
    expect(delinquency(onDue1, DUE[0] + 1).daysPastDue).toBe(0);
    expect(onDue1.penaltyAccrued).toBe(0);
    // Installment 2 is still owed its other half on its own date.
    const after2 = at(state, T, DUE[1] + 1);
    expect(delinquency(after2, DUE[1] + 1)).toEqual({ daysPastDue: 1, overduePrincipal: 200_000, overdueInstallments: 1 });
    expect(after2.installments[1]!.penaltyAccrued).toBe(5_000 + 1_000);
  });
});

describe('a missed installment', () => {
  it('is charged from the day after its due date, never on the due date itself', () => {
    const onDue = at(openLoan(T, D0).state, T, DUE[0]);
    expect(onDue.penaltyAccrued).toBe(0);
    expect(delinquency(onDue, DUE[0]).daysPastDue).toBe(0);
    const dayAfter = at(onDue, T, DUE[0] + 1);
    expect(dayAfter.installments.map((i) => i.penaltyAccrued)).toEqual([5_000 + 2_000, 0, 0]);
    expect(dayAfter.penalty).toBe(7_000);
    expect(dayAfter.tax - onDue.tax).toBe(90 + 1_050); // VAT on a day's interest and on the penalty
    expect(delinquency(dayAfter, DUE[0] + 1).daysPastDue).toBe(1);
  });

  it('paid in part, is charged on what is left of it, and stays overdue from its own due date', () => {
    const late5 = at(openLoan(T, D0).state, T, DUE[0] + 5);
    // 35 days of interest (210.00 + 31.50 VAT), fee 138.00, penalty 50 + 5 × 20 = 150.00 + 22.50 VAT.
    expect(charges(late5)).toBe(55_200);
    const { state, allocation } = applyPayment(late5, 55_200 + 100_000);
    expect(allocation).toMatchObject({
      penalty: 15_000,
      fee: 12_000,
      interest: 21_000,
      tax: 1_800 + 3_150 + 2_250,
      principal: 100_000,
      excess: 0,
    });
    expect(allocation.installments).toEqual([{ number: 1, principal: 100_000, penalty: 15_000 }]);
    const later = at(state, T, DUE[0] + 10);
    expect(later.installments[0]!.penaltyAccrued - 15_000).toBe(5 * 1_500); // 0.5% of 3,000.00, no second ETB 50
    expect(delinquency(later, DUE[0] + 10)).toEqual({ daysPastDue: 10, overduePrincipal: 300_000, overdueInstallments: 1 });
  });

  it('paid less than its charges: penalties first, then the fee — the principal still owed in full', () => {
    const late5 = at(openLoan(T, D0).state, T, DUE[0] + 5);
    const { state, allocation } = applyPayment(late5, 20_000);
    expect(allocation).toMatchObject({ penalty: 15_000, fee: 5_000, interest: 0, tax: 0, principal: 0 });
    expect(state.fee).toBe(7_000);
    expect(unpaid(state)).toEqual([400_000, 400_000, 400_000]);
    expect(delinquency(state, DUE[0] + 5).daysPastDue).toBe(5);
  });
});

describe('several installments overdue at once', () => {
  // Nothing paid by day 65: installment 1 is 35 days late, installment 2 five days.
  const day65 = at(openLoan(T, D0).state, T, D0 + 65);

  it('each carries its own penalty, from its own due date', () => {
    expect(penaltyOwed(day65)).toEqual([5_000 + 35 * 2_000, 5_000 + 5 * 2_000, 0]);
    expect(day65.interest).toBe(65 * 600);
    expect(delinquency(day65, D0 + 65)).toEqual({ daysPastDue: 35, overduePrincipal: 800_000, overdueInstallments: 2 });
    expect(day65.maxDaysPastDue).toBe(35);
  });

  it('a payment of everything due settles both, penalties and principal oldest first', () => {
    const due = 800_000 + charges(day65);
    expect(due).toBe(800_000 + 12_000 + 39_000 + 90_000 + (1_800 + 5_850 + 13_500));
    const { state, allocation } = applyPayment(day65, due);
    expect(allocation.installments).toEqual([
      { number: 1, principal: 400_000, penalty: 75_000 },
      { number: 2, principal: 400_000, penalty: 15_000 },
    ]);
    expect(delinquency(state, D0 + 65).daysPastDue).toBe(0);
    expect(unpaid(state)).toEqual([0, 0, 400_000]);
    expect(state.maxDaysPastDue).toBe(35);
  });

  it('a payment that clears only the oldest leaves the loan overdue from the next one’s due date', () => {
    const { state, allocation } = applyPayment(day65, charges(day65) + 400_000);
    expect(allocation.installments.map((i) => i.number)).toEqual([1, 2]); // installment 2's penalty is paid too
    expect(allocation.installments[0]!.principal).toBe(400_000);
    expect(delinquency(state, D0 + 65)).toEqual({ daysPastDue: 5, overduePrincipal: 400_000, overdueInstallments: 1 });
    // And the penalty goes on, on installment 2 only.
    const next = accrue(state, T, D0 + 66);
    expect(next.state.installments.map((i) => i.penaltyAccrued - i.penaltyPaid)).toEqual([0, 2_000, 0]);
  });

  it('a payment short of the penalties pays the oldest installment’s first', () => {
    const { allocation } = applyPayment(day65, 80_000);
    expect(allocation.installments).toEqual([
      { number: 1, principal: 0, penalty: 75_000 },
      { number: 2, principal: 0, penalty: 5_000 },
    ]);
    expect(allocation.fee).toBe(0);
  });

  it('every installment missed: interest stops at maturity, penalties do not', () => {
    const late = at(openLoan(T, D0).state, T, DUE[2] + 10);
    expect(late.interestAccrued).toBe(90 * 600);
    expect(penaltyOwed(late)).toEqual([5_000 + 70 * 2_000, 5_000 + 40 * 2_000, 5_000 + 10 * 2_000]);
    expect(delinquency(late, DUE[2] + 10)).toEqual({ daysPastDue: 70, overduePrincipal: 1_200_000, overdueInstallments: 3 });
    const { state } = applyPayment(late, totalOutstanding(late));
    expect(state.status).toBe('PAID_OFF');
    expect(repaymentBehavior(state, DUE[2] + 10)).toBe('LATE');
  });
});

describe('a grace period and penalty bands', () => {
  const rules: PenaltyRule[] = [
    { fromDay: 4, toDay: 10, type: 'FIXED', value: '10', frequency: 'DAILY' },
    { fromDay: 11, toDay: null, type: 'FIXED', value: '25', frequency: 'DAILY' },
    { fromDay: 30, toDay: 30, type: 'FIXED', value: '200', frequency: 'ONCE' },
  ];
  const terms = product({ penaltyRules: rules, taxes: [] });

  it('charges nothing for the first three days late, then each band in turn, per installment', () => {
    const day3 = at(openLoan(terms, D0).state, terms, DUE[0] + 3);
    expect(day3.penaltyAccrued).toBe(0);
    expect(delinquency(day3, DUE[0] + 3).daysPastDue).toBe(3); // late, even if not yet charged

    const day35 = at(day3, terms, DUE[0] + 35); // installment 1: 35 days late; installment 2: 5
    expect(penaltyOwed(day35)).toEqual([7 * 1_000 + 25 * 2_500 + 20_000, 2 * 1_000, 0]);
  });
});

describe('a compounding penalty', () => {
  it('compounds on each installment’s own unpaid penalty, not the loan’s', () => {
    const terms = product({
      penaltyRules: [{ fromDay: 1, toDay: null, type: 'PERCENT_BALANCE', value: '1', frequency: 'DAILY' }],
      taxes: [],
      interest: { type: 'NONE', value: '0', basis: 'SIMPLE', afterMaturity: false },
      serviceFee: { type: 'NONE', value: '0' },
    });
    const late = at(openLoan(terms, D0).state, terms, DUE[1] + 2);
    // Installment 2: 1% of 4,000.00, then 1% of 4,040.00.
    expect(late.installments[1]!.penaltyAccrued).toBe(4_000 + 4_040);
    // Installment 1, 32 days: 4,000.00 × (1.01^32 − 1), rounded each day.
    let expected = 0;
    for (let d = 0; d < 32; d += 1) expected += Math.round((400_000 + expected) / 100);
    expect(late.installments[0]!.penaltyAccrued).toBe(expected);
  });
});

describe('a payment on the day the next installment falls due, with an earlier one overdue', () => {
  const day60 = at(openLoan(T, D0).state, T, DUE[1]);

  it('only the earlier installment is late; the one due today is not yet', () => {
    expect(penaltyOwed(day60)).toEqual([5_000 + 30 * 2_000, 0, 0]);
    expect(delinquency(day60, DUE[1])).toEqual({ daysPastDue: 30, overduePrincipal: 400_000, overdueInstallments: 1 });
  });

  it('paying both today leaves nothing late tomorrow', () => {
    const { state } = applyPayment(day60, 800_000 + charges(day60));
    const tomorrow = at(state, T, DUE[1] + 1);
    expect(delinquency(tomorrow, DUE[1] + 1).daysPastDue).toBe(0);
    expect(tomorrow.penaltyAccrued).toBe(day60.penaltyAccrued);
  });

  it('paying only the overdue one today leaves the one due today late tomorrow', () => {
    const { state } = applyPayment(day60, 400_000 + charges(day60));
    const tomorrow = accrue(state, T, DUE[1] + 1);
    expect(delinquency(tomorrow.state, DUE[1] + 1)).toEqual({
      daysPastDue: 1,
      overduePrincipal: 400_000,
      overdueInstallments: 1,
    });
    expect(tomorrow.penalty).toBe(5_000 + 2_000);
  });
});

describe('a payment after a full payoff', () => {
  it('is kept as the borrower’s credit, and every installment is settled', () => {
    const day40 = at(openLoan(T, D0).state, T, D0 + 40);
    const { state, allocation } = applyPayment(day40, totalOutstanding(day40) + 2_500);
    expect(state.status).toBe('PAID_OFF');
    expect(allocation.excess).toBe(2_500);
    expect(state.credit).toBe(2_500);
    expect(unpaid(state)).toEqual([0, 0, 0]);
    expect(penaltyOwed(state)).toEqual([0, 0, 0]);
    expect(repaymentBehavior(state, D0 + 40)).toBe('LATE'); // installment 1 was ten days late
  });
});

describe('reversing a payment', () => {
  it('the latest one: the loan owes exactly what it did before it', () => {
    const day65 = at(openLoan(T, D0).state, T, D0 + 65);
    const { state, allocation } = applyPayment(day65, charges(day65) + 600_000);
    expect(reversePayment(state, allocation)).toEqual(day65);
  });

  it('an earlier one: what is still paid covers the oldest installments first', () => {
    // Installment 1 paid on its due date, installment 2 paid early on day 45;
    // then the first payment turns out not to have been made.
    const first = payOn(openLoan(T, D0).state, T, DUE[0], 434_500);
    const day45 = at(first.state, T, D0 + 45);
    const paid2 = applyPayment(day45, charges(day45) + 400_000);
    expect(unpaid(paid2.state)).toEqual([0, 0, 400_000]);

    const reversed = reversePayment(paid2.state, first.allocation);
    // The ETB 4,000 of principal still paid is installment 1's: oldest first,
    // as if the reversed payment had never been made.
    expect(unpaid(reversed)).toEqual([0, 400_000, 400_000]);
    expect(delinquency(reversed, D0 + 45).daysPastDue).toBe(0);
    expect(at(reversed, T, D0 + 50).penaltyAccrued).toBe(reversed.penaltyAccrued);

    // And the later payment can still be reversed after it.
    const both = reversePayment(reversed, paid2.allocation);
    expect(unpaid(both)).toEqual([400_000, 400_000, 400_000]);
    expect(both.principal).toBe(1_200_000);
  });
});

describe('a payment dated back to before installments fell due', () => {
  it('gives back each installment’s penalty for the days the money was already paid', () => {
    // Paid everything due on day 65, approved on day 70.
    const day65 = at(openLoan(T, D0).state, T, D0 + 65);
    const amount = 800_000 + charges(day65);
    const current = at(day65, T, D0 + 70);
    const result = backdatePayment(current, T, [], D0 + 65, amount);
    expect(delinquency(result.after, D0 + 70).daysPastDue).toBe(0);
    expect(result.giveBack.installments).toEqual([
      { number: 1, penalty: 5 * 2_000 },
      { number: 2, penalty: 5 * 2_000 },
    ]);
    expect(result.giveBack.penalty).toBe(20_000);
    expect(result.giveBack.interest).toBe(5 * 600 - 5 * 200);
  });
});

describe('writing off a loan with several installments overdue', () => {
  it('takes every installment’s balance off and stops the penalties', () => {
    const late = at(openLoan(T, D0).state, T, DUE[2] + 5);
    const { state, amounts } = writeOff(late);
    expect(amounts.principal).toBe(1_200_000);
    expect(amounts.penalty).toBe(late.penalty);
    expect(state.status).toBe('WRITTEN_OFF');
    expect(accrue(state, T, DUE[2] + 50).penalty).toBe(0);
    expect(delinquency(state, DUE[2] + 50).daysPastDue).toBe(0);
  });
});

// ── Any product, any sequence of payments ──────────────────────────────────

/** A small seeded generator, so a failure can be run again. */
function random(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <V>(values: readonly V[]) => values[int(0, values.length - 1)]!;
  return { next, int, pick };
}

function randomTerms(rnd: ReturnType<typeof random>): CompiledTerms {
  const durationDays = rnd.pick([7, 14, 28, 30, 31, 45, 60, 90, 91, 180, 365]);
  const installmentCount = Math.min(durationDays, rnd.pick([1, 2, 3, 4, 6, 12]));
  const interestType = rnd.pick(['NONE', 'FIXED_DAILY', 'PERCENT_DAILY'] as const);
  const penaltyRules: PenaltyRule[] = [];
  const ruleCount = rnd.int(0, 3);
  for (let r = 0; r < ruleCount; r += 1) {
    const fromDay = rnd.int(1, 20);
    const once = rnd.next() < 0.3;
    penaltyRules.push({
      fromDay,
      toDay: once ? fromDay : rnd.next() < 0.5 ? null : fromDay + rnd.int(0, 30),
      type: rnd.pick(['FIXED', 'PERCENT_PRINCIPAL', 'PERCENT_BALANCE'] as const),
      value: rnd.pick(['0.1', '0.5', '1', '2.5', '10', '25']),
      frequency: once ? 'ONCE' : 'DAILY',
    });
  }
  return compileTerms({
    version: 1,
    currency: 'ETB',
    productCode: 'R',
    productName: 'Random',
    principal: String(rnd.int(100, 500_000) + rnd.pick([0, 0.01, 0.33, 0.5, 0.99])),
    durationDays,
    installmentCount,
    serviceFee: rnd.pick([
      { type: 'NONE', value: '0' },
      { type: 'FIXED', value: '25' },
      { type: 'PERCENT', value: '1.5' },
    ] as const),
    interest: {
      type: interestType,
      value: interestType === 'FIXED_DAILY' ? '5' : interestType === 'PERCENT_DAILY' ? rnd.pick(['0.05', '0.1', '0.333']) : '0',
      basis: rnd.pick(['SIMPLE', 'COMPOUND'] as const),
      afterMaturity: rnd.next() < 0.3,
    },
    penaltyRules,
    taxes: rnd.next() < 0.7 ? [{ name: 'VAT', ratePercent: '15', fee: true, interest: true, penalty: rnd.next() < 0.5 }] : [],
  });
}

/** Everything that must hold of any loan, whatever happened to it. */
function expectConsistent(state: LoanState, terms: CompiledTerms, label: string) {
  const sum = (pick: (i: LoanState['installments'][number]) => number) =>
    state.installments.reduce((total, i) => total + pick(i), 0);
  const msg = (what: string) => `${label}: ${what}`;
  expect(sum((i) => i.principalDue), msg('installments add up to the principal')).toBe(terms.principal);
  for (const i of state.installments) {
    expect(i.principalPaid, msg(`installment ${i.number} principal paid`)).toBeGreaterThanOrEqual(0);
    expect(i.principalPaid, msg(`installment ${i.number} not overpaid`)).toBeLessThanOrEqual(i.principalDue);
    expect(i.penaltyPaid, msg(`installment ${i.number} penalty paid`)).toBeGreaterThanOrEqual(0);
    expect(i.penaltyPaid, msg(`installment ${i.number} penalty not overpaid`)).toBeLessThanOrEqual(i.penaltyAccrued);
  }
  if (state.status !== 'WRITTEN_OFF') {
    expect(state.principal, msg('principal = installments unpaid')).toBe(sum((i) => i.principalDue - i.principalPaid));
    expect(state.penalty, msg('penalty = installments unpaid')).toBe(sum((i) => i.penaltyAccrued - i.penaltyPaid));
    expect(state.interest, msg('interest')).toBe(state.interestAccrued - state.interestPaid);
    expect(state.fee, msg('fee')).toBe(state.feeCharged - state.feePaid);
    expect(state.penalty, msg('penalty')).toBe(state.penaltyAccrued - state.penaltyPaid);
    expect(state.tax, msg('tax')).toBe(state.taxAccrued - state.taxPaid);
  }
  expect(state.penaltyAccrued, msg('penalty accrued = installments')).toBe(sum((i) => i.penaltyAccrued));
  expect(state.penaltyPaid, msg('penalty paid = installments')).toBe(sum((i) => i.penaltyPaid));
  expect(state.principalPaid, msg('principal paid = installments')).toBe(sum((i) => i.principalPaid));
  expect(state.principal + state.principalPaid + state.writtenOff, msg('principal accounted for')).toBe(terms.principal);
  for (const key of ['principal', 'interest', 'fee', 'penalty', 'tax', 'credit'] as const) {
    expect(state[key], msg(`${key} is not negative`)).toBeGreaterThanOrEqual(0);
  }
  expect(state.status === 'PAID_OFF', msg('paid off exactly when nothing is owed')).toBe(
    state.status !== 'WRITTEN_OFF' && totalOutstanding(state) === 0,
  );
}

/** Principal paid oldest installment first: no installment has any while an earlier one is short. */
function expectOldestFirst(state: LoanState, label: string) {
  const ordered = [...state.installments].sort((a, b) => a.number - b.number);
  for (let n = 1; n < ordered.length; n += 1) {
    if (ordered[n]!.principalPaid > 0) {
      expect(ordered[n - 1]!.principalPaid, `${label}: installment ${ordered[n - 1]!.number} paid before ${ordered[n]!.number}`).toBe(
        ordered[n - 1]!.principalDue,
      );
    }
  }
}

function expectAllocationAddsUp(allocation: PaymentAllocation, label: string) {
  const parts = allocation.penalty + allocation.fee + allocation.interest + allocation.tax + allocation.principal + allocation.excess;
  expect(parts, `${label}: allocation adds up to the payment`).toBe(allocation.amount);
  expect(allocation.installments.reduce((s, i) => s + i.principal, 0), `${label}: principal by installment`).toBe(allocation.principal);
  expect(allocation.installments.reduce((s, i) => s + i.penalty, 0), `${label}: penalty by installment`).toBe(allocation.penalty);
}

interface Simulated {
  terms: CompiledTerms;
  events: LoanEvent[];
  state: LoanState;
  lastDay: number;
}

/**
 * A loan lived one night at a time: on random days a random payment (a part of
 * what is owed, what is overdue, the next installment, everything, or more).
 */
function simulate(seed: number, check = true): Simulated {
  const rnd = random(seed);
  const terms = randomTerms(rnd);
  let state = openLoan(terms, D0).state;
  const events: LoanEvent[] = [];
  const lastDay = D0 + Math.round(terms.durationDays * rnd.pick([0.5, 1, 1.5, 2])) + rnd.int(0, 40);
  const paymentChance = rnd.pick([0.02, 0.05, 0.15]);
  for (let day = D0; day <= lastDay && state.status === 'ACTIVE'; day += 1) {
    state = accrue(state, terms, day).state;
    if (check) expectConsistent(state, terms, `seed ${seed} day ${day - D0} accrued`);
    if (rnd.next() >= paymentChance) continue;
    const owed = totalOutstanding(state);
    const arrears = delinquency(state, day);
    const nextDue = state.installments.find((i) => i.principalPaid < i.principalDue);
    const choice = rnd.int(0, 5);
    const amount =
      choice === 0
        ? Math.max(1, Math.floor(owed * rnd.next()))
        : choice === 1
          ? Math.max(1, arrears.overduePrincipal + charges(state))
          : choice === 2 && nextDue
            ? nextDue.principalDue - nextDue.principalPaid + charges(state)
            : choice === 3
              ? owed
              : choice === 4
                ? owed + rnd.int(1, 10_000)
                : rnd.int(1, 5_000);
    const { state: after, allocation } = applyPayment(state, amount);
    if (check) {
      const label = `seed ${seed} day ${day - D0} paid ${amount}`;
      expectAllocationAddsUp(allocation, label);
      expectConsistent(after, terms, label);
      expectOldestFirst(after, label);
      // Penalties are paid oldest installment first, and before anything else.
      if (allocation.fee + allocation.interest + allocation.tax + allocation.principal > 0) {
        expect(after.penalty, `${label}: penalties cleared first`).toBe(0);
      }
    }
    events.push({ kind: 'PAYMENT', day, amount });
    state = after;
  }
  return { terms, events, state: accrue(state, terms, lastDay).state, lastDay };
}

const SEEDS = Array.from({ length: 300 }, (_, n) => n + 1);

describe('any installment loan, any payments (300 seeded runs)', () => {
  it('keeps every balance consistent with its installments, after every night and every payment', () => {
    for (const seed of SEEDS) simulate(seed);
  });

  it('owes the same whether accrued every night or caught up on the payment days only', () => {
    for (const seed of SEEDS) {
      const lived = simulate(seed, false);
      expect(replayLoan(lived.terms, D0, lived.events, lived.lastDay), `seed ${seed}`).toEqual(lived.state);
    }
  });

  it('counts days past due from the oldest installment with principal unpaid', () => {
    for (const seed of SEEDS) {
      const { state, lastDay } = simulate(seed, false);
      if (state.status !== 'ACTIVE') continue;
      const oldest = state.installments.find((i) => i.principalPaid < i.principalDue && i.dueDay < lastDay);
      expect(delinquency(state, lastDay).daysPastDue, `seed ${seed}`).toBe(oldest ? lastDay - oldest.dueDay : 0);
    }
  });

  it('after reversing any one payment, still adds up and still pays the oldest installments first', () => {
    for (const seed of SEEDS) {
      const { terms, events, lastDay } = simulate(seed, false);
      const payments = events.filter((e) => e.kind === 'PAYMENT');
      if (payments.length < 2) continue;
      // Live the history again, keeping each payment's allocation.
      let state = openLoan(terms, D0).state;
      const allocations: PaymentAllocation[] = [];
      for (const p of payments) {
        const paid = payOn(state, terms, p.day, p.amount);
        allocations.push(paid.allocation);
        state = paid.state;
      }
      state = at(state, terms, lastDay);
      const which = random(seed).int(0, allocations.length - 1);
      const reversed = reversePayment(state, allocations[which]!);
      const label = `seed ${seed} reversing payment ${which + 1} of ${allocations.length}`;
      expectConsistent(reversed, terms, label);
      expectOldestFirst(reversed, label);
    }
  });
});
