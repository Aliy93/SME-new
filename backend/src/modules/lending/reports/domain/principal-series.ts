import type { Day } from '#modules/lending/domain/business-date.js';
import type { Cents } from '#modules/lending/domain/money.js';

/**
 * Principal still owed at the end of a day, read from the ledger rather than
 * worked out from repayments: every disbursement, principal repaid, write-off
 * and returned payout moves a loan's "Loans receivable" balance on its
 * business date, so the balance at the end of any day is exact, whatever
 * happened since.
 */

/**
 * One day's net movement on one loan's principal (debits less credits on Loans
 * receivable). A line without a loan (an opening balance) counts towards the
 * principal, never as a loan.
 */
export interface PrincipalMovement {
  providerId: string;
  loanId: string | null;
  day: Day;
  amount: Cents;
}

export interface PrincipalPosition {
  /** Principal outstanding at the end of the day. */
  principal: Cents;
  /** Loans with principal outstanding at the end of the day. */
  loans: number;
}

export const positionKey = (providerId: string, day: Day): string => `${providerId}\u0000${day}`;

/**
 * The position of each provider at the end of each asked day. Movements are
 * replayed once, in day order, so the cost is the number of movements plus the
 * number of days asked, not their product.
 */
export function principalPositions(
  movements: readonly PrincipalMovement[],
  asked: ReadonlyArray<{ providerId: string; day: Day }>,
): Map<string, PrincipalPosition> {
  const sorted = [...movements].sort((a, b) => a.day - b.day);
  const wanted = [...asked].sort((a, b) => a.day - b.day);
  const balances = new Map<string, Map<string, Cents>>();
  const totals = new Map<string, PrincipalPosition>();
  const positions = new Map<string, PrincipalPosition>();

  let next = 0;
  for (const ask of wanted) {
    for (; next < sorted.length && sorted[next]!.day <= ask.day; next += 1) {
      const m = sorted[next]!;
      const total = totals.get(m.providerId) ?? { principal: 0, loans: 0 };
      totals.set(m.providerId, total);
      total.principal += m.amount;
      if (m.loanId === null) continue;
      const loans = balances.get(m.providerId) ?? new Map<string, Cents>();
      balances.set(m.providerId, loans);
      const before = loans.get(m.loanId) ?? 0;
      const after = before + m.amount;
      loans.set(m.loanId, after);
      total.loans += (after > 0 ? 1 : 0) - (before > 0 ? 1 : 0);
    }
    const total = totals.get(ask.providerId);
    positions.set(positionKey(ask.providerId, ask.day), {
      principal: total?.principal ?? 0,
      loans: total?.loans ?? 0,
    });
  }
  return positions;
}
