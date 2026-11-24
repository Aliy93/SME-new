import type { SystemAccountKey } from '#modules/lending/domain/accounting/chart.js';
import type { Day } from '#modules/lending/domain/business-date.js';
import type { Cents } from '#modules/lending/domain/money.js';
import type { JournalType } from '#modules/lending/domain/types.js';

/**
 * A journal that breaks the double-entry rules: a bug in the caller, never a
 * user mistake. The transaction it is part of rolls back.
 */
export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerError';
  }
}

export interface JournalLineInput {
  account: SystemAccountKey;
  debit?: Cents;
  credit?: Cents;
  memo?: string;
}

export interface JournalInput {
  providerId: string;
  loanId?: string | null;
  businessDay: Day;
  type: JournalType;
  description: string;
  /** Same key twice posts once. Derive it from the business event, not from a random value. */
  idempotencyKey: string;
  createdById: string;
  reversalOfId?: string;
  lines: JournalLineInput[];
}

export interface NormalizedLine {
  account: SystemAccountKey;
  debit: Cents;
  credit: Cents;
  memo?: string;
}

export interface PostedJournal {
  id: string;
  journalNo: string;
  duplicate: boolean;
}

export interface FundPosition {
  cash: Cents;
  reserved: Cents;
  available: Cents;
}

/**
 * The rules every journal obeys, checked before anything is written: amounts
 * are whole santim, a line is a debit or a credit and never both, and the two
 * sides are equal.
 */
export function validateJournalLines(lines: JournalLineInput[]): {
  lines: NormalizedLine[];
  total: Cents;
} {
  const normalized: NormalizedLine[] = [];
  let debits = 0;
  let credits = 0;

  for (const line of lines) {
    const debit = line.debit ?? 0;
    const credit = line.credit ?? 0;
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) {
      throw new LedgerError(`Line on ${line.account} is not a whole number of minor units.`);
    }
    if (debit < 0 || credit < 0) {
      throw new LedgerError(`Line on ${line.account} carries a negative amount.`);
    }
    if (debit > 0 && credit > 0) {
      throw new LedgerError(`Line on ${line.account} is both a debit and a credit.`);
    }
    if (debit === 0 && credit === 0) continue;
    normalized.push({ account: line.account, debit, credit, memo: line.memo });
    debits += debit;
    credits += credit;
  }

  if (normalized.length < 2) {
    throw new LedgerError('A journal needs at least one debit and one credit.');
  }
  if (debits !== credits) {
    throw new LedgerError(`Journal does not balance: debits ${debits} ≠ credits ${credits}.`);
  }
  return { lines: normalized, total: debits };
}
