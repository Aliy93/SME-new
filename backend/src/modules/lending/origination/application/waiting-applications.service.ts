import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { EVENT_BUS, type EventBus } from '#core/application/ports/event-bus.port.js';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import { formatMoney, type Cents } from '#modules/lending/domain/money.js';
import { parseTerms, sameCost } from '#modules/lending/domain/terms.js';
import { SYSTEM_ACTOR } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingEvents, type DocumentApprovedEvent } from '#modules/lending/kernel/application/lending-events.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  BORROWER_NOTIFIER,
  type BorrowerNotifier,
} from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';
import {
  LENDING_LOCKS,
  type LendingLocks,
} from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import { BorrowerBanking } from '#modules/lending/borrowers/application/bank-accounts.service.js';
import { BorrowerDocuments } from '#modules/lending/borrowers/application/borrower-documents.service.js';
import { BorrowerIdentity } from '#modules/lending/borrowers/application/borrower-identity.service.js';
import { outstandingDocuments, snapshotOf } from '#modules/lending/borrowers/domain/document-checklist.js';
import {
  PRODUCTS,
  TERMS,
  type ProductRepository,
  type TermsRepository,
} from '#modules/lending/catalogue/domain/catalogue.repositories.js';
import type { LoanProduct } from '#modules/lending/catalogue/domain/product.entity.js';
import type { EligibilityResult } from '../domain/eligibility.js';
import { Disbursements } from './disbursements.service.js';
import { documentNeeds } from './document-needs.js';
import { EligibilityService } from './eligibility.service.js';
import { LoanOrigination } from './loan-origination.service.js';
import { APPLICATIONS, type ApplicationRecord, type ApplicationRepository } from './ports/application.repository.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import {
  STAFF_ALERTS,
  type StaffAlerts,
} from '#modules/lending/kernel/application/ports/staff-alerts.port.js';

/** Why a waiting application closed without becoming a loan, in the borrower's words. */
export interface Closure {
  code: 'TIMED_OUT' | 'PRODUCT' | 'NOT_ELIGIBLE' | 'LIMIT' | 'ACCOUNT' | 'TERMS' | 'PRICE';
  /** Kept as the application's note, and the SMS's {reason}. */
  en: string;
  /** The SMS's {reason} when it goes out in Amharic. */
  am: string;
}

/** Eligibility answers that pass by themselves: the application keeps waiting rather than close. */
const PASSING_CODES = ['BANK_CHECKING', 'BANK_UNAVAILABLE', 'APPLICATIONS_PAUSED', 'DISBURSEMENTS_PAUSED'] as const;
type PassingCode = (typeof PASSING_CODES)[number];
const PASSING = new Set<string>(PASSING_CODES);

/**
 * Why a waiting application whose documents are all approved has not moved
 * on, as the next look would find it. CLOSES: it closes then, for this reason.
 * BANK_CHECKING, BANK_UNAVAILABLE, APPLICATIONS_PAUSED, DISBURSEMENTS_PAUSED:
 * it waits for something that passes by itself. PROVIDER_NOT_LENDING,
 * NOT_ENOUGH_FUNDS: it cannot become a loan until the lender is active again or
 * its fund has the money. DISBURSEMENTS_PAUSED also holds an application under
 * review, which nobody can approve until then.
 */
export type WaitingHold =
  | { code: 'CLOSES' | PassingCode | 'PROVIDER_NOT_LENDING'; reason: string }
  | { code: 'NOT_ENOUGH_FUNDS'; reason: string; available: Cents };

/**
 * What became of one look at a waiting application: still waiting, with a
 * loan officer now (SUBMITTED), made into a loan (LOAN), closed (LAPSED), or
 * already gone on by another way (GONE: withdrawn, rejected, moved on).
 */
export type WaitingOutcome = 'WAITING' | 'SUBMITTED' | 'LOAN' | 'LAPSED' | 'GONE';

const DAY_MS = 86_400_000;
/** Waiting applications looked at in one maintenance pass; the rest are next. */
const SWEEP_BATCH = 200;

const PRODUCT_GONE: Closure = {
  code: 'PRODUCT',
  en: 'This loan product is no longer offered.',
  am: 'ይህ የብድር ዓይነት ከእንግዲህ አይሰጥም።',
};

/**
 * Applications sent while documents were still being checked. Once every
 * document the product asks for is approved and in date, one moves on by
 * itself — to a loan officer, or straight to a loan for an instant product —
 * but only on what the borrower agreed to: if they no longer qualify, their
 * limit fell below the amount, the account can no longer be paid, the
 * lender's terms or the price changed, it closes (LAPSED) with the reason and
 * the borrower is told they can apply again. It also lapses after the set
 * number of days.
 *
 * Triggered when a reviewer approves a document (in the background, so the
 * reviewer does not wait for the bank), and by every maintenance pass, which
 * catches anything missed and the time limit.
 */
@Injectable()
export class WaitingApplications implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('WaitingApplications');
  private unsubscribe: (() => void) | null = null;

  constructor(
    @Inject(APPLICATIONS) private readonly applications: ApplicationRepository,
    @Inject(PRODUCTS) private readonly products: ProductRepository,
    @Inject(TERMS) private readonly terms: TermsRepository,
    @Inject(LENDING_LOCKS) private readonly locks: LendingLocks,
    @Inject(BORROWER_NOTIFIER) private readonly notifier: BorrowerNotifier,
    @Inject(STAFF_ALERTS) private readonly staffAlerts: StaffAlerts,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    @Inject(EVENT_BUS) private readonly events: EventBus,
    private readonly eligibility: EligibilityService,
    private readonly origination: LoanOrigination,
    private readonly disbursements: Disbursements,
    private readonly identity: BorrowerIdentity,
    private readonly banking: BorrowerBanking,
    private readonly documents: BorrowerDocuments,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.events.subscribe<DocumentApprovedEvent>(LendingEvents.DocumentApproved, (event) => {
      // Not awaited: the reviewer's screen does not wait for the bank or the payout.
      void this.moveOnFor(event.payload.borrowerId);
    });
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
  }

  /** Every application of the borrower waiting for documents, moved on where it can be. Never throws. */
  async moveOnFor(borrowerId: string): Promise<WaitingOutcome[]> {
    const outcomes: WaitingOutcome[] = [];
    try {
      for (const application of await this.applications.waiting({ borrowerId, take: 20 })) {
        outcomes.push(await this.attempt(application));
      }
    } catch (error) {
      this.logger.error({ err: error, borrowerId }, 'Waiting applications could not be looked at');
    }
    return outcomes;
  }

  /** One maintenance pass: moves on what is ready, lapses what waited too long. */
  async sweep(now: Date = new Date()): Promise<{ movedOn: number; lapsed: number }> {
    let movedOn = 0;
    let lapsed = 0;
    for (const application of await this.applications.waiting({ take: SWEEP_BATCH })) {
      const outcome = await this.attempt(application, now);
      if (outcome === 'SUBMITTED' || outcome === 'LOAN') movedOn += 1;
      if (outcome === 'LAPSED') lapsed += 1;
    }
    return { movedOn, lapsed };
  }

  /** `moveOn`, with a failure logged and the application left waiting for the next look. */
  private async attempt(application: ApplicationRecord, now?: Date): Promise<WaitingOutcome> {
    try {
      return await this.moveOn(application, now);
    } catch (error) {
      this.logger.error({ err: error, applicationId: application.id }, 'A waiting application could not be moved on');
      return 'WAITING';
    }
  }

  /** Moves one waiting application on, closes it, or leaves it waiting. */
  async moveOn(header: ApplicationRecord, now: Date = new Date()): Promise<WaitingOutcome> {
    const timedOut = await this.timedOut(header, now);
    if (timedOut) return this.close(header, timedOut);
    const product = await this.products.findById(header.productId);
    if (!product) return this.close(header, PRODUCT_GONE);
    // Until every document is approved there is nothing to do, and the bank is not asked.
    const before = await this.documents.productChecklist(header.borrowerId, documentNeeds(product));
    if (outstandingDocuments(before).length) return 'WAITING';
    // As applying does: the bank is asked first, never while the borrower lock is held.
    await this.banking.prepareForProduct(header.borrowerId, header.productId, 'APPLY');

    let step: { outcome: 'GONE' | 'WAITING' } | { outcome: 'LAPSED'; closure: Closure } | { outcome: 'SUBMITTED' } | { outcome: 'LOAN'; loanId: string };
    try {
      step = await this.tx.run(async () => {
        await this.locks.acquire(lockNames.borrower(header.borrowerId));
        const application = await this.applications.find(header.id);
        if (application?.status !== 'AWAITING_DOCUMENTS') return { outcome: 'GONE' as const };
        // As of now, under the lock: a document may have expired, or the product may ask for more.
        const checklist = await this.documents.productChecklist(application.borrowerId, documentNeeds(product));
        if (outstandingDocuments(checklist).length) return { outcome: 'WAITING' as const };

        const changed = await this.changedSince(application, product);
        if (changed === 'WAIT') return { outcome: 'WAITING' as const };
        if (changed) {
          await this.applications.lapse(application.id, changed.en);
          this.recordClosed(application, changed);
          return { outcome: 'LAPSED' as const, closure: changed };
        }

        // The loan is granted on the documents approved now.
        await this.applications.moveOn(application.id, JSON.stringify(snapshotOf(checklist)));
        const requiresReview = product.definition().requiresReview;
        this.audit.recordOnCommit({
          actorId: SYSTEM_ACTOR.id,
          actorName: SYSTEM_ACTOR.name,
          actorType: 'SYSTEM',
          action: 'APPLICATION_DOCUMENTS_APPROVED',
          entity: 'LoanApplication',
          entityId: application.id,
          details: { applicationNo: application.applicationNo, next: requiresReview ? 'REVIEW' : 'LOAN' },
        });
        if (requiresReview) return { outcome: 'SUBMITTED' as const };
        const { loan } = await this.origination.createFromApplication(
          application.id,
          application.requestedAmount,
          SYSTEM_ACTOR,
        );
        return { outcome: 'LOAN' as const, loanId: loan.id };
      }, RETRY_DEADLOCKS);
    } catch (error) {
      // Not enough in the provider's fund, or the provider stopped lending: nothing
      // was written, and the next look tries again until the application lapses.
      if (error instanceof ApiError && error.status === 409) {
        this.logger.warn({ applicationId: header.id, reason: error.message }, 'A waiting application cannot become a loan yet');
        return 'WAITING';
      }
      throw error;
    }

    if (step.outcome === 'LAPSED') {
      await this.tellClosed(header, step.closure);
    } else if (step.outcome === 'SUBMITTED') {
      const borrower = await this.identity.find(header.borrowerId);
      void this.notifier.notify({
        phone: borrower.phoneNumber,
        template: 'APPLICATION_IN_REVIEW',
        vars: { applicationNo: header.applicationNo },
        entity: 'LoanApplication',
        entityId: header.id,
      });
      // Now a loan officer decides it: they are told it is waiting.
      void this.staffAlerts.send({
        template: 'APPLICATION_TO_REVIEW',
        vars: {
          applicationNo: header.applicationNo,
          amount: formatMoney(header.requestedAmount, await this.settings.currency()),
          product: product.name,
        },
        about: {
          entity: 'LoanApplication',
          entityId: header.id,
          providerId: header.providerId,
          borrowerId: header.borrowerId,
        },
        link: consolePages.application(header.id),
      });
    } else if (step.outcome === 'LOAN') {
      // The payout's own message (sent, or not sent) tells the borrower.
      await this.disbursements.execute(step.loanId, SYSTEM_ACTOR);
    }
    return step.outcome;
  }

  /**
   * What holds a waiting application whose documents are all approved, or null
   * when nothing does and the next look moves it on. Read-only, for the staff
   * page, which has today's eligibility worked out already. An unexpected
   * failure of the next look is not foreseen here: it is only in the log.
   */
  async holdUp(
    application: ApplicationRecord,
    product: LoanProduct,
    eligibility: EligibilityResult,
    now: Date = new Date(),
  ): Promise<WaitingHold | null> {
    const timedOut = await this.timedOut(application, now);
    if (timedOut) return { code: 'CLOSES', reason: timedOut.en };
    const changed = await this.changedSince(application, product, eligibility);
    // WAIT is only ever one of the passing answers of this eligibility.
    if (changed === 'WAIT') return { code: eligibility.reasonCode as PassingCode, reason: eligibility.reason };
    if (changed) return { code: 'CLOSES', reason: changed.en };
    // A reviewed product goes to a loan officer, who approves it on the money there is then.
    if (product.definition().requiresReview) return null;
    const problem = await this.origination.lendingProblem(application.providerId, application.requestedAmount);
    if (!problem) return null;
    return problem.code === 'NOT_ENOUGH_FUNDS'
      ? { code: problem.code, reason: problem.message, available: problem.available }
      : { code: problem.code, reason: problem.message };
  }

  /** Why it closes for having waited too long, or null while it still may wait. */
  private async timedOut(application: ApplicationRecord, now: Date): Promise<Closure | null> {
    const waitDays = await this.settings.applicationWaitDays();
    if (now.getTime() - application.createdAt.getTime() <= waitDays * DAY_MS) return null;
    return {
      code: 'TIMED_OUT',
      en: `Your documents were not approved within ${waitDays} days.`,
      am: `ሰነዶችዎ በ${waitDays} ቀናት ውስጥ አልጸደቁም።`,
    };
  }

  /**
   * What changed since the borrower applied that the application cannot go on
   * with, null when nothing did, or WAIT when the answer is only for now (the
   * bank is being read, applications or disbursements are paused). Today's
   * eligibility is worked out unless the caller has it.
   */
  private async changedSince(
    application: ApplicationRecord,
    product: LoanProduct,
    known?: EligibilityResult,
  ): Promise<Closure | 'WAIT' | null> {
    const eligibility =
      known ??
      (await this.eligibility.evaluate(await this.identity.find(application.borrowerId), application.productId, {
        excludeApplicationId: application.id,
      }));
    if (!eligibility.eligible) {
      if (PASSING.has(eligibility.reasonCode)) return 'WAIT';
      return { code: 'NOT_ELIGIBLE', en: eligibility.reason, am: 'ለዚህ ብድር ያለዎት ብቁነት ተቀይሯል።' };
    }
    const currency = await this.settings.currency();
    if (application.requestedAmount > eligibility.maxAmount) {
      const limit = formatMoney(eligibility.maxAmount, currency);
      const asked = formatMoney(application.requestedAmount, currency);
      return {
        code: 'LIMIT',
        en: `You can now borrow up to ${limit}, less than the ${asked} you asked for.`,
        am: `አሁን መበደር የሚችሉት እስከ ${limit} ድረስ ነው፤ ይህም ከጠየቁት ${asked} ያነሰ ነው።`,
      };
    }
    if (application.requestedAmount < eligibility.minAmount) {
      const least = formatMoney(eligibility.minAmount, currency);
      return {
        code: 'LIMIT',
        en: `The smallest amount for this loan is now ${least}.`,
        am: `የዚህ ብድር ዝቅተኛ መጠን አሁን ${least} ነው።`,
      };
    }
    const accounts = await this.banking.accounts(application.borrowerId);
    if (!accounts.some((a) => a.accountNumber === application.disbursementAccount)) {
      return {
        code: 'ACCOUNT',
        en: 'The account you chose can no longer receive the money.',
        am: 'የመረጡት ሂሳብ ገንዘቡን መቀበል አይችልም።',
      };
    }
    const activeTerms = await this.terms.active(application.providerId);
    if (activeTerms && !(await this.applications.hasAcceptedTerms(application.borrowerId, activeTerms.id))) {
      return {
        code: 'TERMS',
        en: 'The lender’s terms and conditions changed.',
        am: 'የአበዳሪው ውሎችና ሁኔታዎች ተቀይረዋል።',
      };
    }
    const today = await this.origination.termsFor(product, application.requestedAmount);
    let agreed = null;
    try {
      agreed = application.agreedTerms ? parseTerms(application.agreedTerms) : null;
    } catch {
      // Unreadable: treated as changed, never as agreed.
    }
    if (!agreed || !sameCost(agreed, today)) {
      return { code: 'PRICE', en: 'The cost of this loan changed.', am: 'የዚህ ብድር ወጪ ተቀይሯል።' };
    }
    return null;
  }

  /** Closes a waiting application that timed out or lost its product. */
  private async close(header: ApplicationRecord, closure: Closure): Promise<WaitingOutcome> {
    const closed = await this.tx.run(async () => {
      if (!(await this.applications.lapse(header.id, closure.en))) return false;
      this.recordClosed(header, closure);
      return true;
    }, RETRY_DEADLOCKS);
    if (!closed) return 'GONE';
    await this.tellClosed(header, closure);
    return 'LAPSED';
  }

  private recordClosed(application: ApplicationRecord, closure: Closure): void {
    this.audit.recordOnCommit({
      actorId: SYSTEM_ACTOR.id,
      actorName: SYSTEM_ACTOR.name,
      actorType: 'SYSTEM',
      action: 'APPLICATION_LAPSED',
      entity: 'LoanApplication',
      entityId: application.id,
      details: { applicationNo: application.applicationNo, reason: closure.code, note: closure.en },
    });
  }

  private async tellClosed(application: ApplicationRecord, closure: Closure): Promise<void> {
    const borrower = await this.identity.find(application.borrowerId);
    void this.notifier.notify({
      phone: borrower.phoneNumber,
      template: 'APPLICATION_LAPSED',
      vars: { applicationNo: application.applicationNo, reason: closure.en },
      varsAm: { reason: closure.am },
      entity: 'LoanApplication',
      entityId: application.id,
    });
  }
}
