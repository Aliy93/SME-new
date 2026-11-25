import type { Cents } from '../money.js';
import type { SystemAccountKey } from './chart.js';

/** What a provider collects for itself and moves out of the loan fund. Principal stays to be lent again. */
export const COLLECTION_COMPONENTS = ['INTEREST', 'FEE', 'PENALTY', 'TAX'] as const;
export type CollectionComponent = (typeof COLLECTION_COMPONENTS)[number];

/** The account whose balance is what can still be transferred. */
export const COLLECTION_ACCOUNT: Readonly<Record<CollectionComponent, SystemAccountKey>> = {
  INTEREST: 'COLLECTED_INTEREST',
  FEE: 'COLLECTED_FEE',
  PENALTY: 'COLLECTED_PENALTY',
  TAX: 'TAX_PAYABLE',
};

export const COLLECTION_LABELS: Readonly<Record<CollectionComponent, string>> = {
  INTEREST: 'Interest',
  FEE: 'Service fees',
  PENALTY: 'Penalties',
  TAX: 'Tax',
};

/** The journal lines that set aside the income a repayment collected; none when it collected none. */
export function setAsideLines(collected: { interest: Cents; fee: Cents; penalty: Cents }) {
  const total = collected.interest + collected.fee + collected.penalty;
  if (total === 0) return null;
  return [
    { account: 'COLLECTED_INCOME' as const, debit: total },
    { account: 'COLLECTED_INTEREST' as const, credit: collected.interest },
    { account: 'COLLECTED_FEE' as const, credit: collected.fee },
    { account: 'COLLECTED_PENALTY' as const, credit: collected.penalty },
  ];
}
