import type { Day } from '#modules/lending/domain/business-date.js';
import type { Cents } from '#modules/lending/domain/money.js';

export interface AccountRow {
  id: string;
  code: string;
  name: string;
  type: string;
  systemKey: string;
  balance: Cents;
  isActive: boolean;
}

export interface AccountSums {
  id: string;
  code: string;
  name: string;
  type: string;
  systemKey: string;
  balance: Cents;
  debit: Cents;
  credit: Cents;
}

export interface JournalRow {
  id: string;
  journalNo: string;
  businessDay: Day;
  type: string;
  description: string;
  total: Cents;
  createdAt: Date;
  loan: { id: string; loanNumber: string } | null;
  reversalOfId: string | null;
  lines: Array<{ code: string; name: string; debit: Cents; credit: Cents; memo: string | null }>;
}

export interface LedgerLineRow {
  businessDay: Day;
  journalNo: string;
  type: string;
  description: string;
  memo: string | null;
  debit: Cents;
  credit: Cents;
}

export interface LoanSubledger {
  principal: Cents;
  interest: Cents;
  fee: Cents;
  penalty: Cents;
  tax: Cents;
  credit: Cents;
}

/** Read side of the books (reports, verification, exports). */
export interface LedgerQueries {
  providers(onlyId?: string | null): Promise<Array<{ id: string; name: string; code: string }>>;
  accounts(providerId: string): Promise<AccountRow[]>;
  /** Every account with the sums of its lines (up to `asOfDay` when given). */
  accountSums(providerId: string, asOfDay?: Day): Promise<AccountSums[]>;
  /** Outstanding balances of the provider's booked loans (the sub-ledger). */
  loanSubledger(providerId: string): Promise<LoanSubledger>;
  journals(query: {
    providerId: string;
    from: Day;
    to: Day;
    type?: string;
    page: number;
    pageSize: number;
  }): Promise<{ rows: JournalRow[]; total: number }>;
  account(accountId: string): Promise<{
    id: string;
    providerId: string;
    providerName: string;
    code: string;
    name: string;
    type: string;
  } | null>;
  /** Debit and credit sums of an account before a day (its opening balance). */
  sumsBefore(accountId: string, day: Day): Promise<{ debit: Cents; credit: Cents }>;
  lines(accountId: string, from: Day, to: Day, limit: number): Promise<LedgerLineRow[]>;
}

export const LEDGER_QUERIES = Symbol('LedgerQueries');
