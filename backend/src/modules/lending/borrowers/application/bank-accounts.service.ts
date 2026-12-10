import { setTimeout as pause } from 'node:timers/promises';
import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import { listedBranch } from '#modules/lending/domain/branches.js';
import { dayToIso, today } from '#modules/lending/domain/business-date.js';
import type { CbsAccount, CbsCustomerInfo } from '#modules/lending/domain/core-banking-data.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import { normalizeFieldName } from '#modules/lending/domain/scoring.js';
import { CORE_BANKING_FIELD_KEYS } from '#modules/lending/domain/scoring-fields.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  BRANCH_DIRECTORY,
  type BranchDirectory,
} from '#modules/lending/kernel/application/ports/branch-directory.port.js';
import {
  LENDING_CORE_BANKING,
  type LendingCoreBanking,
} from '#modules/lending/kernel/application/ports/lending-core-banking.port.js';
import { LENDING_LOCKS, type LendingLocks } from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import {
  PRODUCTS,
  SCORING_MODELS,
  type ProductRepository,
  type ScoringModelRepository,
} from '#modules/lending/catalogue/domain/catalogue.repositories.js';
import { holderName, scoredAccount, type BorrowerAccountRecord } from '../domain/borrower.js';
import {
  ABANDONED_FETCH_MS,
  fetchIsRunning,
  figuresUsable,
  profileIsCurrent,
  homeBranch,
  sameBasis,
  summarizeCustomer,
  summarizeStatements,
  windowStart,
  type CoreBankingValues,
  type FiguresPolicy,
} from '../domain/core-banking-figures.js';
import { FetchQueue } from './fetch-queue.js';
import { BORROWERS, type BorrowerRepository } from './ports/borrower.repository.js';

export interface AccountLookup {
  accounts: CbsAccount[];
  simulated: boolean;
}

/** Sign-in waits at most this long for the bank; the borrower can refresh later. */
const SIGN_IN_LOOKUP_TIMEOUT_MS = 8_000;
/** What a screen waits for a quick bank before showing "still checking". */
const VIEW_WAIT_MS = 2_500;
/** What an application waits for fresh figures before deciding on the last good ones. */
const APPLY_WAIT_MS = 15_000;
/** Borrowers waiting for their bank records, per instance; more are asked for on their next visit. */
const MAX_WAITING = 1_000;
/** Accounts and name checked within this long are not looked up again at sign-in. */
const BANK_DETAILS_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * What core banking says about a borrower: the accounts their number holds
 * (and from those, their name), and the figures credit scoring reads.
 * Never called inside a transaction: a slow bank must not hold a lock.
 *
 * The figures are read in the background, a few borrowers at a time: a first
 * statement takes the bank minutes. Meanwhile the borrower sees "still
 * checking", and the decision follows when the figures arrive.
 */
@Injectable()
export class BorrowerBanking implements OnApplicationShutdown {
  private readonly logger = new Logger('BorrowerBanking');
  private readonly queue: FetchQueue;
  private readonly claimed = new Set<string>();

  constructor(
    @Inject(BORROWERS) private readonly borrowers: BorrowerRepository,
    @Inject(LENDING_CORE_BANKING) private readonly coreBanking: LendingCoreBanking,
    @Inject(PRODUCTS) private readonly products: ProductRepository,
    @Inject(SCORING_MODELS) private readonly scoring: ScoringModelRepository,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
    @Inject(LENDING_LOCKS) private readonly locks: LendingLocks,
    @Inject(BRANCH_DIRECTORY) private readonly branches: BranchDirectory,
  ) {
    this.queue = new FetchQueue({
      workers: config.lending.coreBanking.statementWorkers,
      maxWaiting: MAX_WAITING,
    });
  }

  /** Reads cut short by a stop are free to start again at once. */
  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([...this.claimed].map((id) => this.borrowers.releaseProfileFetch(id)));
  }

  accounts(borrowerId: string): Promise<BorrowerAccountRecord[]> {
    return this.borrowers.accounts(borrowerId);
  }

  /** The bank's accounts for a number; throws when core banking cannot answer. */
  async lookup(phoneNumber: string, options: { timeoutMs?: number } = {}): Promise<AccountLookup> {
    return {
      accounts: await this.coreBanking.customerAccounts(phoneNumber, options),
      simulated: this.coreBanking.simulated,
    };
  }

  /** The lookup sign-in makes: never a reason to refuse the sign-in. */
  async lookupForSignIn(phoneNumber: string): Promise<AccountLookup | null> {
    try {
      return await this.lookup(phoneNumber, { timeoutMs: SIGN_IN_LOOKUP_TIMEOUT_MS });
    } catch (error) {
      this.logger.warn({ err: error }, 'Account lookup failed at sign-in');
      return null;
    }
  }

  /** A returning borrower with no name, no accounts, or none confirmed in the last day. */
  async detailsAreStale(borrower: { id: string; fullName: string | null }): Promise<boolean> {
    if (!borrower.fullName) return true;
    const latest = await this.borrowers.lastAccountVerification(borrower.id);
    return !latest || Date.now() - latest.getTime() > BANK_DETAILS_MAX_AGE_MS;
  }

  /**
   * Stores a lookup: the verified accounts become exactly the ones the bank
   * returned, and the name is taken from them. The bank's name replaces
   * whatever was there; a simulated lookup only fills a missing name.
   */
  async applyLookup(
    borrower: { id: string; phoneNumber: string; fullName: string | null },
    lookup: AccountLookup,
    context: { reason: 'SIGN_IN' | 'BORROWER_REFRESH'; ipAddress?: string | null; userAgent?: string | null },
  ): Promise<{ fullName: string | null }> {
    const name = holderName(lookup.accounts);
    const rename = name !== null && name !== borrower.fullName && (!borrower.fullName || !lookup.simulated);
    await this.tx.run(async () => {
      await this.borrowers.replaceAccounts(
        borrower.id,
        lookup.accounts,
        lookup.simulated ? 'SIMULATED' : 'CBS',
      );
      if (rename) await this.borrowers.setFullName(borrower.id, name);
    }, RETRY_DEADLOCKS);
    await this.audit.record({
      actorId: borrower.phoneNumber,
      actorType: 'BORROWER',
      action: 'BORROWER_ACCOUNTS_REFRESHED',
      entity: 'Borrower',
      entityId: borrower.id,
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
      details: {
        count: lookup.accounts.length,
        simulated: lookup.simulated,
        reason: context.reason,
        ...(rename ? { nameFromBank: name, previousName: borrower.fullName } : {}),
      },
    });
    return { fullName: rename ? name : borrower.fullName };
  }

  /**
   * The borrower chooses the account loans are paid into and scoring reads,
   * one of their verified accounts. Under the borrower's lock, so two choices
   * made at once leave one. Figures read from another account no longer
   * decide a loan: the chosen account's are asked for at once, and the app
   * shows "checking" until they arrive.
   */
  async chooseAccount(
    borrower: { id: string; phoneNumber: string; branchCode: string | null },
    accountNumber: string,
    context: { ipAddress?: string | null; userAgent?: string | null },
  ): Promise<BorrowerAccountRecord[]> {
    const previous = await this.tx.run(async () => {
      await this.locks.acquire(lockNames.borrower(borrower.id));
      const before = scoredAccount(await this.borrowers.accounts(borrower.id));
      if (!(await this.borrowers.chooseAccount(borrower.id, accountNumber, new Date()))) {
        throw new ApiError(404, 'That account is not one of your verified accounts. Load your accounts from the bank and try again.');
      }
      return before;
    }, RETRY_DEADLOCKS);
    if (previous !== accountNumber) {
      await this.audit.record({
        actorId: borrower.phoneNumber,
        actorType: 'BORROWER',
        action: 'BORROWER_ACCOUNT_CHOSEN',
        entity: 'Borrower',
        entityId: borrower.id,
        ipAddress: context.ipAddress,
        userAgent: context.userAgent,
        details: { accountNumber, previous },
      });
      await this.prefetch(borrower);
    }
    return this.borrowers.accounts(borrower.id);
  }

  // ── Core-banking figures for scoring ──────────────────────────────────────

  private async policy(): Promise<FiguresPolicy> {
    const [hours, days] = await Promise.all([
      this.settings.bankDataRefreshHours(),
      this.settings.bankDataMaxAgeDays(),
    ]);
    return { refreshAfterMs: hours * 3_600_000, maxAgeMs: days * 86_400_000 };
  }

  /**
   * Has a borrower's figures brought up to date in the background if they are
   * due, and waits at most `waitMs` for them.
   */
  async requestProfile(borrowerId: string, waitMs = 0): Promise<void> {
    const [existing, policy, accounts] = await Promise.all([
      this.borrowers.coreBankingProfile(borrowerId),
      this.policy(),
      this.borrowers.accounts(borrowerId),
    ]);
    if (profileIsCurrent(existing, new Date(), policy, scoredAccount(accounts))) return;
    const job = this.queue.run(borrowerId, () => this.fetchProfile(borrowerId));
    if (!job) {
      this.logger.warn({ ...this.queue.state }, 'Too many borrowers are waiting for their bank records');
      return;
    }
    if (waitMs > 0) await Promise.race([job, pause(waitMs)]);
  }

  /** The same for staff trying out a scoring model. */
  refreshProfile(borrowerId: string): Promise<void> {
    return this.requestProfile(borrowerId, APPLY_WAIT_MS);
  }

  /** Whether a borrower's figures are being read now, here or on another instance. */
  async profileChecking(borrowerId: string): Promise<boolean> {
    if (this.queue.has(borrowerId)) return true;
    return fetchIsRunning(await this.borrowers.coreBankingProfile(borrowerId), new Date());
  }

  private async fetchProfile(borrowerId: string): Promise<void> {
    try {
      const now = new Date();
      const claimed = await this.borrowers.claimProfileFetch(
        borrowerId,
        now,
        new Date(now.getTime() - ABANDONED_FETCH_MS),
      );
      if (!claimed) return;
      this.claimed.add(borrowerId);
      try {
        await this.readProfile(borrowerId);
      } finally {
        await this.borrowers.releaseProfileFetch(borrowerId);
        this.claimed.delete(borrowerId);
      }
    } catch (error) {
      this.logger.error({ err: error, borrowerId }, 'Bank records could not be read');
    }
  }

  /**
   * Reads the figures from core banking: the customer record and statement of
   * the account the borrower chose, or of every account until they choose.
   * Every account's customer record is still read, for the home branch (the
   * account opened first, whichever is chosen). A bank that cannot be reached
   * leaves the last good figures of the same account in place and is asked
   * again after ten minutes; figures of another account are dropped.
   */
  private async readProfile(borrowerId: string): Promise<void> {
    const now = new Date();
    const [existing, policy, accounts] = await Promise.all([
      this.borrowers.coreBankingProfile(borrowerId),
      this.policy(),
      this.borrowers.accounts(borrowerId),
    ]);
    const basis = scoredAccount(accounts);
    // Another instance may have read them while this borrower waited in line.
    if (profileIsCurrent(existing, now, policy, basis)) return;

    const todayIso = dayToIso(today(now));
    const scored = accounts.filter((a) => basis === null || a.accountNumber === basis);
    const results = await Promise.allSettled(
      accounts.map(async ({ accountNumber }) => {
        const forScoring = basis === null || accountNumber === basis;
        const [info, statement] = await Promise.all([
          this.coreBanking.customerInfo(accountNumber),
          forScoring ? this.coreBanking.statement(accountNumber, windowStart(todayIso), now) : Promise.resolve(null),
        ]);
        return { info, statement, forScoring };
      }),
    );
    const read = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const readForScoring = read.filter((r) => r.forScoring);
    const failures = scored.length - readForScoring.length;
    if (results.length > read.length) {
      const reason = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason as unknown;
      this.logger.warn(
        { err: reason, failures: results.length - read.length, accounts: results.length },
        'Accounts could not be read for scoring',
      );
    }
    const lastError =
      accounts.length === 0
        ? 'The borrower has no verified accounts.'
        : failures
          ? `${failures} of ${scored.length} account(s) could not be read from core banking.`
          : null;
    const sameAccounts = existing !== null && sameBasis(existing, basis);
    const keepOld = Boolean(lastError && existing?.fetchedAt && sameAccounts);
    const values =
      keepOld || readForScoring.length === 0
        ? null
        : {
            ...summarizeCustomer(readForScoring.map((r) => r.info), todayIso),
            ...summarizeStatements(readForScoring.map((r) => r.statement ?? []), todayIso),
          };
    const figures: { values?: string; accountCount?: number; basis?: string | null; fetchedAt?: Date | null } = {};
    if (values) {
      Object.assign(figures, { values: JSON.stringify(values), accountCount: readForScoring.length, basis });
      if (!lastError) figures.fetchedAt = now;
      // The answers of a new choice that came back in part: not a complete read.
      else if (!sameAccounts) figures.fetchedAt = null;
    } else if (!sameAccounts) {
      // Figures of another account never decide a loan.
      Object.assign(figures, { values: '{}', accountCount: 0, basis, fetchedAt: null });
    }
    await this.noteBranch(borrowerId, read.map((r) => r.info));
    await this.borrowers.saveCoreBankingProfile(borrowerId, { ...figures, attemptedAt: now, lastError });
  }

  // ── Home branch ───────────────────────────────────────────────────────────

  private async noteBranch(borrowerId: string, infos: CbsCustomerInfo[]): Promise<void> {
    const named = homeBranch(infos);
    const branch = named && listedBranch(named, await this.branchList());
    if (!(await this.borrowers.noteBankBranch(borrowerId, branch, new Date()))) return;
    await this.audit.record({
      actorId: 'SYSTEM',
      actorType: 'SYSTEM',
      action: 'BORROWER_BRANCH_CHANGED',
      entity: 'Borrower',
      entityId: borrowerId,
      details: { branchCode: branch, source: 'CBS' },
    });
  }

  /** The codes on the bank's list of branches. */
  private async branchList(): Promise<string[]> {
    return (await this.branches.branches()).map((b) => b.code);
  }

  /**
   * Borrowers whose branch is written as core banking has it (132) get the
   * code of the bank's list (ET0010132), the one staff are confined by. Those
   * who came before the list did are put right by the next maintenance pass.
   */
  async matchBranchesToList(): Promise<number> {
    const used = await this.borrowers.bankBranches();
    if (used.length === 0) return 0;
    const list = await this.branchList();
    let matched = 0;
    for (const from of used) {
      const to = listedBranch(from, list);
      if (to === from) continue;
      const borrowers = await this.borrowers.renameBankBranch(from, to);
      if (borrowers === 0) continue;
      matched += borrowers;
      await this.audit.record({
        actorId: 'SYSTEM',
        actorType: 'SYSTEM',
        action: 'BORROWER_BRANCH_CHANGED',
        entity: 'Borrower',
        details: { from, branchCode: to, borrowers, source: 'CBS' },
      });
    }
    return matched;
  }

  /** Asks core banking for a borrower's home branch now: staff handed it back to core banking. Never throws. */
  relearnBranch(borrowerId: string): Promise<void> {
    return this.learnBranch(borrowerId);
  }

  /** Asks core banking which branch a borrower belongs to. */
  private async learnBranch(borrowerId: string): Promise<void> {
    try {
      const accounts = await this.borrowers.accounts(borrowerId);
      const answers = await Promise.allSettled(
        accounts.map((a) => this.coreBanking.customerInfo(a.accountNumber)),
      );
      const infos = answers.flatMap((a) => (a.status === 'fulfilled' ? [a.value] : []));
      await this.noteBranch(borrowerId, infos);
    } catch (error) {
      this.logger.warn({ err: error, borrowerId }, 'The branch of a borrower could not be read');
    }
  }

  /** The daily pass over borrowers whose branch nobody has named yet. */
  async learnMissingBranches(limit: number): Promise<number> {
    const borrowers = await this.borrowers.withoutBranch(limit);
    for (const id of borrowers) await this.learnBranch(id);
    return borrowers.length;
  }

  /**
   * The figures a decision may use; null when there are none, they are too
   * old, or they were read from another account than the one chosen.
   */
  async profileValues(borrowerId: string): Promise<CoreBankingValues | null> {
    const [profile, policy, accounts] = await Promise.all([
      this.borrowers.coreBankingProfile(borrowerId),
      this.policy(),
      this.borrowers.accounts(borrowerId),
    ]);
    if (!profile || !figuresUsable(profile, new Date(), policy, scoredAccount(accounts))) return null;
    try {
      const values = JSON.parse(profile.values) as CoreBankingValues;
      return Object.keys(values).length ? values : null;
    } catch {
      return null;
    }
  }

  /** Whether a provider's scoring model uses any core-banking field. */
  async providerScoresOnCoreBanking(providerId: string): Promise<boolean> {
    const parameters = await this.scoring.get(providerId);
    return parameters.some((p) =>
      p.rules.some((r) => CORE_BANKING_FIELD_KEYS.has(normalizeFieldName(r.field))),
    );
  }

  /**
   * Asks for a borrower's figures if the product about to be evaluated needs
   * them. Call before evaluating eligibility, never inside a transaction.
   */
  async prepareForProduct(borrowerId: string, productId: string, purpose: 'VIEW' | 'APPLY'): Promise<void> {
    const product = await this.products.findById(productId);
    if (product?.requiresScoring) await this.prepareForProvider(borrowerId, product.providerId, purpose);
  }

  async prepareForProvider(borrowerId: string, providerId: string, purpose: 'VIEW' | 'APPLY'): Promise<void> {
    try {
      if (!(await this.providerScoresOnCoreBanking(providerId))) return;
      await this.requestProfile(borrowerId, purpose === 'VIEW' ? VIEW_WAIT_MS : APPLY_WAIT_MS);
    } catch (error) {
      // Eligibility then decides what to do without fresh figures.
      this.logger.error({ err: error }, 'Bank records could not be asked for');
    }
  }

  /**
   * At sign-in: starts reading the figures, so they are often there when an
   * offer is opened, and the branch of a borrower who has none.
   */
  async prefetch(borrower: { id: string; phoneNumber: string; branchCode: string | null }): Promise<void> {
    try {
      if (!borrower.branchCode) {
        void this.queue.run(`branch:${borrower.id}`, () => this.learnBranch(borrower.id));
      }
      const products = await this.products.visibleTo([borrower.phoneNumber]);
      const providers = new Set(products.filter((p) => p.requiresScoring).map((p) => p.providerId));
      for (const providerId of providers) {
        if (await this.providerScoresOnCoreBanking(providerId)) return await this.requestProfile(borrower.id);
      }
    } catch (error) {
      this.logger.warn({ err: error }, 'Bank records could not be asked for at sign-in');
    }
  }
}
