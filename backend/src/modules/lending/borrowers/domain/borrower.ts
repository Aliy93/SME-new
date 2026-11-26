import { titleCase } from '#modules/lending/domain/format.js';
import { containsMarkup } from '#core/domain/plain-text.js';

/**
 * A borrower, as the super app identifies them: by phone number. Every loan,
 * application, repayment and intent hangs off the immutable `id`, never off
 * the number, so a borrower who changes SIM keeps their history: the record
 * takes the new number and keeps the old ones in its phone history.
 */
export type BorrowerStatus = 'ACTIVE' | 'BLOCKED' | 'MERGED';

export interface BorrowerRecord {
  id: string;
  phoneNumber: string;
  fullName: string | null;
  status: string;
  isNpl: boolean;
  nplSince: Date | null;
  mergedIntoId: string | null;
  /** Home branch; null until core banking or staff name one. */
  branchCode: string | null;
  branchSource: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
  createdAt: Date;
}

/** The branch of a merged record: what staff said wins, then the record that stays. */
export function homeAfterMerge(
  target: Pick<BorrowerRecord, 'branchCode' | 'branchSource'>,
  source: Pick<BorrowerRecord, 'branchCode' | 'branchSource'>,
): Pick<BorrowerRecord, 'branchCode' | 'branchSource'> {
  const fromSource =
    source.branchCode !== null &&
    (target.branchCode === null || (source.branchSource === 'STAFF' && target.branchSource !== 'STAFF'));
  const { branchCode, branchSource } = fromSource ? source : target;
  return { branchCode, branchSource };
}

/** How a number came to be on a borrower's record. */
export type PhoneLinkSource = 'REGISTRATION' | 'ACCOUNT_MATCH' | 'APPROVAL';

export interface BorrowerAccountRecord {
  id: string;
  accountNumber: string;
  accountName: string | null;
  /** CBS (confirmed by core banking) or SIMULATED. */
  source: string;
  verifiedAt: Date;
  /** When the borrower chose it; null for the others (one account at most). */
  chosenAt: Date | null;
}

/**
 * The account a borrower borrows on: the one they chose, or their only one.
 * Null when they hold several and have not chosen (the app asks them to).
 */
export function accountInUse<T extends { chosenAt: Date | null }>(accounts: readonly T[]): T | null {
  return accounts.find((a) => Boolean(a.chosenAt)) ?? (accounts.length === 1 ? accounts[0]! : null);
}

/**
 * The account credit scoring reads: the one the borrower chose. Null until
 * they choose: then every verified account is read, as before the choice
 * existed (for a borrower with one account, the same thing).
 */
export function scoredAccount<T extends { accountNumber: string; chosenAt: Date | null }>(
  accounts: readonly T[],
): string | null {
  return accounts.find((a) => Boolean(a.chosenAt))?.accountNumber ?? null;
}

export interface MergeResult {
  movedLoans: number;
  movedApplications: number;
  movedIntents: number;
  movedAccounts: number;
  movedAcceptances: number;
}

const MAX_NAME_LENGTH = 100;

/**
 * The account holder's name across the accounts core banking returned, or null
 * when the bank gave none usable. The name on most accounts wins — a borrower
 * with a personal and a business account is named as the person — and ties go
 * to the first account. A name the bank keeps in capitals is shown in normal case.
 */
export function holderName(accounts: ReadonlyArray<{ accountName: string | null }>): string | null {
  const tally = new Map<string, { name: string; count: number }>();
  for (const account of accounts) {
    const name = (account.accountName ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
    if (!name || !/\p{L}/u.test(name) || containsMarkup(name)) continue;
    const key = name.toLowerCase();
    const entry = tally.get(key) ?? { name, count: 0 };
    entry.count += 1;
    tally.set(key, entry);
  }
  let best: { name: string; count: number } | null = null;
  for (const entry of tally.values()) if (!best || entry.count > best.count) best = entry;
  if (!best) return null;
  return /[A-Z]/.test(best.name) && best.name === best.name.toUpperCase()
    ? titleCase(best.name)
    : best.name;
}
