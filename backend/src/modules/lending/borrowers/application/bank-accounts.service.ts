import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import { dayToIso, today } from '#modules/lending/domain/business-date.js';
import type { CbsAccount } from '#modules/lending/domain/core-banking-data.js';
import { normalizeFieldName } from '#modules/lending/domain/scoring.js';
import { CORE_BANKING_FIELD_KEYS } from '#modules/lending/domain/scoring-fields.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import {
  LENDING_CORE_BANKING,
  type LendingCoreBanking,
} from '#modules/lending/kernel/application/ports/lending-core-banking.port.js';
import {
  PRODUCTS,
  SCORING_MODELS,
  type ProductRepository,
  type ScoringModelRepository,
} from '#modules/lending/catalogue/domain/catalogue.repositories.js';
import { holderName, type BorrowerAccountRecord } from '../domain/borrower.js';
import {
  profileIsCurrent,
  summarizeCustomer,
  summarizeStatements,
  windowStart,
  type CoreBankingValues,
} from '../domain/core-banking-figures.js';
import { BORROWERS, type BorrowerRepository } from './ports/borrower.repository.js';

export interface AccountLookup {
  accounts: CbsAccount[];
  simulated: boolean;
}

/** Sign-in waits at most this long for the bank; the borrower can refresh later. */
const SIGN_IN_LOOKUP_TIMEOUT_MS = 8_000;
/** Accounts and name checked within this long are not looked up again at sign-in. */
const BANK_DETAILS_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * What core banking says about a borrower: the accounts their number holds
 * (and from those, their name), and the figures credit scoring reads.
 * Never called inside a transaction: a slow bank must not hold a lock.
 */
@Injectable()
export class BorrowerBanking {
  private readonly logger = new Logger('BorrowerBanking');

  constructor(
    @Inject(BORROWERS) private readonly borrowers: BorrowerRepository,
    @Inject(LENDING_CORE_BANKING) private readonly coreBanking: LendingCoreBanking,
    @Inject(PRODUCTS) private readonly products: ProductRepository,
    @Inject(SCORING_MODELS) private readonly scoring: ScoringModelRepository,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly audit: LendingAuditTrail,
  ) {}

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
    });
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

  // ── Core-banking figures for scoring ──────────────────────────────────────

  /**
   * Brings a borrower's figures up to date if they are more than a day old. A
   * bank that cannot be reached leaves the last good figures in place and is
   * asked again after ten minutes.
   */
  async refreshProfile(borrowerId: string, now = new Date()): Promise<void> {
    const existing = await this.borrowers.coreBankingProfile(borrowerId);
    if (profileIsCurrent(existing, now)) return;

    const accounts = await this.borrowers.accounts(borrowerId);
    const todayIso = dayToIso(today(now));
    const results = await Promise.allSettled(
      accounts.map(async ({ accountNumber }) => {
        const [info, statement] = await Promise.all([
          this.coreBanking.customerInfo(accountNumber),
          this.coreBanking.statement(accountNumber, windowStart(todayIso), now),
        ]);
        return { info, statement };
      }),
    );
    const read = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const failures = results.length - read.length;
    if (failures) {
      const reason = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason as unknown;
      this.logger.warn({ err: reason, failures, accounts: results.length }, 'Accounts could not be read for scoring');
    }
    const lastError =
      accounts.length === 0
        ? 'The borrower has no verified accounts.'
        : failures
          ? `${failures} of ${accounts.length} account(s) could not be read from core banking.`
          : null;
    const keepOld = Boolean(lastError && existing?.fetchedAt);
    const values =
      keepOld || read.length === 0
        ? null
        : {
            ...summarizeCustomer(read.map((r) => r.info), todayIso),
            ...summarizeStatements(read.map((r) => r.statement), todayIso),
          };
    await this.borrowers.saveCoreBankingProfile(borrowerId, {
      ...(values ? { values: JSON.stringify(values), accountCount: read.length } : {}),
      ...(values && !lastError ? { fetchedAt: now } : {}),
      attemptedAt: now,
      lastError,
    });
  }

  /** The stored figures, or null when core banking has never answered for this borrower. */
  async profileValues(borrowerId: string): Promise<CoreBankingValues | null> {
    const profile = await this.borrowers.coreBankingProfile(borrowerId);
    if (!profile) return null;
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
   * Refreshes a borrower's figures if the product about to be evaluated needs
   * them. Call before evaluating eligibility, never inside a transaction.
   */
  async prepareForProduct(borrowerId: string, productId: string): Promise<void> {
    const product = await this.products.findById(productId);
    if (!product?.requiresScoring || !(await this.providerScoresOnCoreBanking(product.providerId))) return;
    try {
      await this.refreshProfile(borrowerId);
    } catch (error) {
      // Eligibility then decides what to do without fresh figures.
      this.logger.error({ err: error }, 'Core-banking profile refresh failed');
    }
  }
}
