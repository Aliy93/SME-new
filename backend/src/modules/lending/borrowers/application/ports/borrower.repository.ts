import type {
  BorrowerAccountRecord,
  BorrowerRecord,
  PhoneLinkSource,
} from '#modules/lending/borrowers/domain/borrower.js';

export interface CoreBankingProfileRecord {
  values: string;
  accountCount: number;
  fetchedAt: Date | null;
  attemptedAt: Date;
  lastError: string | null;
  /** A fetch is running since then. */
  startedAt: Date | null;
  /** The account the figures were read from (the borrower's choice); null: every account. */
  basis: string | null;
}

/**
 * Borrowers, their phone history, verified bank accounts and stored
 * core-banking figures. Writes join the ambient transaction.
 */
export interface BorrowerRepository {
  findById(id: string): Promise<BorrowerRecord | null>;
  /** The borrower whose current number this is. */
  findByPhone(phoneNumber: string): Promise<BorrowerRecord | null>;
  /** The borrower who used this number before (phone history). */
  findByHistoricPhone(phoneNumber: string): Promise<BorrowerRecord | null>;
  create(phoneNumber: string, fullName: string | null): Promise<BorrowerRecord>;
  touchLastSeen(id: string): Promise<BorrowerRecord>;
  setFullName(id: string, fullName: string): Promise<void>;
  setStatus(id: string, status: string): Promise<void>;

  // ── Home branch ───────────────────────────────────────────────────────────
  /** The branch staff say (null: whatever core banking says next). */
  setBranch(id: string, branchCode: string | null): Promise<void>;
  /**
   * Notes that core banking was asked, and the branch it named if any. A
   * branch set by staff stays. True when the branch changed.
   */
  noteBankBranch(id: string, branchCode: string | null, askedAt: Date): Promise<boolean>;
  /** The branch codes borrowers have from core banking (not from staff). */
  bankBranches(): Promise<string[]>;
  /** Writes a branch core banking named in another way. Returns the borrowers changed; those staff placed stay. */
  renameBankBranch(from: string, to: string): Promise<number>;
  /** Borrowers with accounts and no branch, those not asked about for longest first. */
  withoutBranch(limit: number): Promise<string[]>;

  // ── Phone history ─────────────────────────────────────────────────────────
  phoneEntry(phoneNumber: string): Promise<{ borrowerId: string; isCurrent: boolean } | null>;
  phoneNumbers(borrowerId: string): Promise<string[]>;
  /**
   * Makes the number the borrower's current one in the history (others become
   * past). A null source keeps how an existing entry was first linked.
   */
  makeCurrentPhone(borrowerId: string, phoneNumber: string, linkedBy: PhoneLinkSource | null): Promise<void>;
  /** The number they sign in with. */
  setPhoneNumber(borrowerId: string, phoneNumber: string): Promise<void>;

  // ── Accounts ──────────────────────────────────────────────────────────────
  accounts(borrowerId: string): Promise<BorrowerAccountRecord[]>;
  /** The accounts become exactly these (CBS or SIMULATED). */
  replaceAccounts(
    borrowerId: string,
    accounts: ReadonlyArray<{ accountNumber: string; accountName: string | null }>,
    source: 'CBS' | 'SIMULATED',
  ): Promise<void>;
  lastAccountVerification(borrowerId: string): Promise<Date | null>;
  /**
   * Makes this the borrower's chosen account and no other. False when they
   * hold no such verified account. Run under the borrower's lock.
   */
  chooseAccount(borrowerId: string, accountNumber: string, at: Date): Promise<boolean>;
  /** Borrowers holding one of these account numbers (bank-confirmed only, unless asked). */
  holdersOfAccounts(accountNumbers: readonly string[], includeSimulated?: boolean): Promise<string[]>;
  matchedAccount(borrowerId: string, accountNumbers: readonly string[]): Promise<string | null>;

  // ── Merging duplicate records ─────────────────────────────────────────────
  /** Re-points everything keyed by borrower id; returns how many of each moved. */
  moveDependents(
    sourceId: string,
    targetId: string,
  ): Promise<{ loans: number; applications: number; intents: number; acceptances: number }>;
  /** Moves accounts the survivor does not hold; drops the rest. Returns how many moved. */
  moveAccounts(sourceId: string, targetId: string): Promise<number>;
  movePhones(sourceId: string, targetId: string): Promise<void>;
  updateAfterMerge(
    targetId: string,
    values: {
      isNpl: boolean;
      nplSince: Date | null;
      status: string;
      fullName: string | null;
      firstSeenAt: Date;
      branchCode: string | null;
      branchSource: string | null;
    },
  ): Promise<void>;
  /** Keeps the absorbed row resolvable and frees its number. */
  markMerged(sourceId: string, targetId: string): Promise<void>;
  loanCount(borrowerId: string): Promise<number>;

  // ── Core-banking figures ──────────────────────────────────────────────────
  coreBankingProfile(borrowerId: string): Promise<CoreBankingProfileRecord | null>;
  /**
   * Claims the fetch of a borrower's figures: false when another one has been
   * running since after `abandonedBefore`.
   */
  claimProfileFetch(borrowerId: string, now: Date, abandonedBefore: Date): Promise<boolean>;
  releaseProfileFetch(borrowerId: string): Promise<void>;
  saveCoreBankingProfile(
    borrowerId: string,
    values: {
      values?: string;
      accountCount?: number;
      /** Null clears it: the figures stored no longer belong to a complete read. */
      fetchedAt?: Date | null;
      attemptedAt: Date;
      lastError: string | null;
      /** Set together with `values`: the account they were read from, null for every account. */
      basis?: string | null;
    },
  ): Promise<void>;
}

export const BORROWERS = Symbol('BorrowerRepository');
