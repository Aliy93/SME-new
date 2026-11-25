import type { Day } from './business-date.js';
import {
  accrue,
  applyPayment,
  openLoan,
  reversePayment,
  type LoanState,
  type PaymentAllocation,
} from './engine.js';
import type { Cents } from './money.js';
import type { CompiledTerms } from './terms.js';

/**
 * A payment dated before the day it is recorded.
 *
 * Money handed over at a branch on Monday and approved on Thursday was the
 * borrower's on Monday: the interest and penalties charged in between are not
 * theirs to pay. The loan is worked out again as if the payment had been
 * recorded on its own day, and the difference is the charge to give back.
 *
 * Only the days after the loan's last movement can be worked out again. A
 * payment recorded later was allocated, and receipted, on what the loan owed
 * that day; rewriting it is not something a back-dated entry may do.
 *
 * The loan is rebuilt from its opening, and the result must be exactly what is
 * stored. When it is not (balances carried over from another system, say) the
 * payment cannot be back-dated, and is recorded as of today.
 */

/** Charges booked for days on which the money was already the borrower's. */
export interface GiveBack {
  interest: Cents;
  penalty: Cents;
  tax: Cents;
  /** The penalty's split over the installments it was charged on. */
  installments: Array<{ number: number; penalty: Cents }>;
}

/** What happened to a loan after it opened, in order. */
export type LoanEvent =
  | { kind: 'PAYMENT'; day: Day; amount: Cents }
  | { kind: 'REVERSAL'; day: Day; allocation: PaymentAllocation; giveBack?: GiveBack | null };

export class BackdatingError extends Error {}

export interface BackdatedPayment {
  allocation: PaymentAllocation;
  after: LoanState;
  /** Charges already booked for the days the money was the borrower's: to give back. */
  giveBack: GiveBack;
}

export const isNothing = (g: GiveBack): boolean => g.interest === 0 && g.penalty === 0 && g.tax === 0;

/**
 * The payment turned out not to be one (a cheque that bounced): the charges
 * given back with it are owed again.
 */
export function chargeAgain(input: LoanState, giveBack: GiveBack): LoanState {
  const penalties = new Map(giveBack.installments.map((i) => [i.number, i.penalty]));
  return {
    ...input,
    status: input.status === 'PAID_OFF' && !isNothing(giveBack) ? 'ACTIVE' : input.status,
    interest: input.interest + giveBack.interest,
    interestAccrued: input.interestAccrued + giveBack.interest,
    penalty: input.penalty + giveBack.penalty,
    penaltyAccrued: input.penaltyAccrued + giveBack.penalty,
    tax: input.tax + giveBack.tax,
    taxAccrued: input.taxAccrued + giveBack.tax,
    installments: input.installments.map((i) => ({
      ...i,
      penaltyAccrued: i.penaltyAccrued + (penalties.get(i.number) ?? 0),
    })),
  };
}

/** The loan's balances at the start of `toDay`, from its opening and its history. */
export function replayLoan(
  terms: CompiledTerms,
  disbursementDay: Day,
  events: readonly LoanEvent[],
  toDay: Day,
): LoanState {
  let state = openLoan(terms, disbursementDay).state;
  for (const event of events) {
    state = accrue(state, terms, event.day).state;
    if (event.kind === 'PAYMENT') {
      state = applyPayment(state, event.amount).state;
    } else {
      state = reversePayment(state, event.allocation);
      if (event.giveBack) state = chargeAgain(state, event.giveBack);
    }
  }
  return accrue(state, terms, toDay).state;
}

/** The earliest day a payment on this loan may be dated. */
export function earliestValueDay(state: LoanState, events: readonly LoanEvent[]): Day {
  return events.reduce((latest, event) => Math.max(latest, event.day), state.disbursementDay);
}

/** Credit is left out: refunds and held payments change it without changing what is owed. */
function sameBalances(a: LoanState, b: LoanState): boolean {
  const key = ({ credit: _credit, installments, ...rest }: LoanState) =>
    JSON.stringify([
      Object.entries(rest).sort(([x], [y]) => (x < y ? -1 : 1)),
      installments.map((i) => [
        i.number,
        i.dueDay,
        i.principalDue,
        i.principalPaid,
        i.penaltyAccrued,
        i.penaltyPaid,
      ]),
    ]);
  return key(a) === key(b);
}

/**
 * Applies a payment on an earlier day than the loan is accrued to. `current`
 * is the loan as stored, `events` everything that happened to it, in order.
 */
export function backdatePayment(
  current: LoanState,
  terms: CompiledTerms,
  events: readonly LoanEvent[],
  valueDay: Day,
  amount: Cents,
): BackdatedPayment {
  if (valueDay < current.disbursementDay) {
    throw new BackdatingError('A payment cannot be dated before the loan was paid out.');
  }
  if (valueDay < earliestValueDay(current, events)) {
    throw new BackdatingError('A payment cannot be dated before the loan’s last payment.');
  }
  const owedThen = replayLoan(terms, current.disbursementDay, events, valueDay);
  const owedNow = accrue(owedThen, terms, current.accruedThrough).state;
  if (!sameBalances(owedNow, current)) {
    throw new BackdatingError(
      'What this loan owed on that day cannot be worked out from its history. Record the payment as of today.',
    );
  }

  const { state: paid, allocation } = applyPayment(owedThen, amount);
  const after = accrue(paid, terms, current.accruedThrough).state;
  return {
    allocation,
    after: {
      ...after,
      // A loan paid off then is settled through today as well.
      accruedThrough: current.accruedThrough,
      credit: current.credit + allocation.excess,
    },
    giveBack: {
      interest: current.interestAccrued - after.interestAccrued,
      penalty: current.penaltyAccrued - after.penaltyAccrued,
      tax: current.taxAccrued - after.taxAccrued,
      installments: current.installments
        .map((i, index) => ({
          number: i.number,
          penalty: i.penaltyAccrued - after.installments[index]!.penaltyAccrued,
        }))
        .filter((i) => i.penalty > 0),
    },
  };
}
