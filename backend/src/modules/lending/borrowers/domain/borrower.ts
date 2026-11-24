import { titleCase } from '#modules/lending/domain/format.js';
import { containsMarkup } from '#modules/lending/domain/plain-text.js';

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
  firstSeenAt: Date;
  lastSeenAt: Date;
  createdAt: Date;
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
