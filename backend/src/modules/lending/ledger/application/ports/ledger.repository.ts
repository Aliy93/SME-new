import type { SystemAccountKey } from '#modules/lending/domain/accounting/chart.js';
import type { Day } from '#modules/lending/domain/business-date.js';
import type { Cents } from '#modules/lending/domain/money.js';
import type { AccountType, JournalType } from '#modules/lending/domain/types.js';

export interface LedgerAccountRef {
  id: string;
  systemKey: string;
  type: string;
  isActive: boolean;
}

export interface NewJournal {
  journalNo: string;
  providerId: string;
  loanId: string | null;
  businessDay: Day;
  type: JournalType;
  description: string;
  idempotencyKey: string;
  total: Cents;
  reversalOfId: string | null;
  createdById: string;
}

export interface NewLedgerLine {
  accountId: string;
  debit: Cents;
  credit: Cents;
  memo?: string;
}

/**
 * The provider books: accounts with cached balances, immutable journals and
 * their lines. Writes join the ambient transaction.
 */
export interface LedgerRepository {
  /** Creates the accounts a provider's book is missing; returns how many. */
  provisionChart(
    providerId: string,
    accounts: ReadonlyArray<{ key: string; code: string; name: string; type: AccountType }>,
  ): Promise<number>;
  journalByKey(
    idempotencyKey: string,
  ): Promise<{ id: string; journalNo: string; providerId: string; total: Cents } | null>;
  accounts(providerId: string, keys: readonly string[]): Promise<LedgerAccountRef[]>;
  /** Inserts the journal and its lines; returns the journal id. */
  insertJournal(journal: NewJournal, lines: readonly NewLedgerLine[]): Promise<string>;
  /** Moves a cached balance by a signed amount (atomic increment). */
  moveBalance(accountId: string, amount: Cents): Promise<void>;
  journalForReversal(journalId: string): Promise<{
    providerId: string;
    loanId: string | null;
    lines: Array<{ account: SystemAccountKey; debit: Cents; credit: Cents; memo: string | null }>;
  } | null>;
  /** What every journal of a loan adds up to, per account (accounts that net to zero left out). */
  loanNet(loanId: string): Promise<Array<{ account: SystemAccountKey; debit: Cents; credit: Cents }>>;
  /** Cached balance of one system account (0 when the provider has none). */
  balanceOf(providerId: string, key: SystemAccountKey): Promise<Cents>;
  /** Principal reserved for loans awaiting confirmation from core banking. */
  reservedFunds(providerId: string): Promise<Cents>;
}

export const LEDGER = Symbol('LedgerRepository');
