import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { parseEthiopianMobile } from '#modules/lending/domain/format.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import { centsToDecimal, formatMoney, toCents, type Cents } from '#modules/lending/domain/money.js';
import { normalizeFieldName, scoreBorrower } from '#modules/lending/domain/scoring.js';
import { CORE_BANKING_FIELD_KEYS } from '#modules/lending/domain/scoring-fields.js';
import { parsePenaltyRules } from '#modules/lending/domain/terms.js';
import { staffActorOf, type LendingActor } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  BORROWER_NOTIFIER,
  type BorrowerNotifier,
} from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';
import {
  DOCUMENT_NUMBERS,
  type DocumentNumbers,
} from '#modules/lending/kernel/application/ports/document-numbers.port.js';
import {
  LENDING_LOCKS,
  type LendingLocks,
} from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { StaffNames } from '#modules/lending/kernel/application/staff-names.js';
import { BorrowerBanking } from '#modules/lending/borrowers/application/bank-accounts.service.js';
import { BorrowerDocuments } from '#modules/lending/borrowers/application/borrower-documents.service.js';
import { BorrowerIdentity } from '#modules/lending/borrowers/application/borrower-identity.service.js';
import {
  describeOutstanding,
  outstandingDocuments,
  snapshotOf,
  waitingOnBorrower,
} from '#modules/lending/borrowers/domain/document-checklist.js';
import { describeFee, describeInterest } from '#modules/lending/catalogue/application/products.use-cases.js';
import { ScoringUseCases } from '#modules/lending/catalogue/application/scoring.use-cases.js';
import {
  PRODUCTS,
  TERMS,
  type ProductRepository,
  type TermsRepository,
} from '#modules/lending/catalogue/domain/catalogue.repositories.js';
import type { LoanProduct } from '#modules/lending/catalogue/domain/product.entity.js';
import type { ScoringParameterDraft } from '#modules/lending/domain/scoring.js';
import { Disbursements, type DisbursementRunStatus } from './disbursements.service.js';
import { documentNeeds } from './document-needs.js';
import type { EligibilityReasonCode } from '../domain/eligibility.js';
import { EligibilityService, type EligibilityBorrower } from './eligibility.service.js';
import { LoanOrigination } from './loan-origination.service.js';
import { APPLICATIONS, type ApplicationRecord, type ApplicationRepository } from './ports/application.repository.js';
import { ORIGINATION_QUERIES, type OriginationQueries } from './ports/origination-queries.port.js';
import { WaitingApplications, type WaitingHold } from './waiting-applications.service.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import {
  STAFF_ALERTS,
  type StaffAlerts,
} from '#modules/lending/kernel/application/ports/staff-alerts.port.js';

export interface SubmitApplicationResult {
  applicationId: string;
  applicationNo: string;
  status: 'AWAITING_DOCUMENTS' | 'SUBMITTED' | 'DISBURSED' | 'APPROVED' | 'FAILED';
  loanId: string | null;
  disbursement: DisbursementRunStatus | null;
}

export interface ProductOffer {
  id: string;
  name: string;
  description: string;
  minAmount: Cents;
  maxAmount: Cents;
  durationDays: number;
  installmentCount: number;
  serviceFee: string;
  interest: string;
  penalties: string[];
  /** Price as values, so the borrower app can word it in the reader's language. */
  feeRule: { type: string; value: string };
  interestRule: { type: string; value: string; basis: string };
  requiresReview: boolean;
  /** What this borrower is approved for, before deducting what they owe. */
  ceiling: Cents;
  /** What they can draw right now. Zero unless eligible. */
  available: Cents;
  floor: Cents;
  eligible: boolean;
  reason: string;
  reasonCode: EligibilityReasonCode;
  reasonParams: Record<string, string | number>;
  /** Principal owed to this provider, plus amounts awaiting a decision. */
  committed: Cents;
  documentsNeeded: number;
  documentsWaiting: number;
}

const DISBURSEMENTS_OFF =
  'Disbursements to core banking are switched off, so no application can be approved. Switch them on again under Settings › Lending first.';

function describePenalty(rule: ReturnType<typeof parsePenaltyRules>[number]): string {
  const amount =
    rule.type === 'FIXED'
      ? Number(rule.value).toLocaleString('en-US', { minimumFractionDigits: 2 })
      : `${Number(rule.value)}%`;
  const when = rule.frequency === 'ONCE' ? 'once' : 'per day';
  const range = !rule.toDay
    ? `from day ${rule.fromDay}`
    : rule.toDay === rule.fromDay
      ? `on day ${rule.fromDay}`
      : `days ${rule.fromDay}–${rule.toDay}`;
  return `${amount} ${when}, ${range} late`;
}

/**
 * Applications: a borrower applies (eligibility evaluated again inside the
 * borrower lock — the eligibility screen's answer is only advice); a reviewer
 * approves (as of now, never above today's limit) or rejects; the borrower
 * may withdraw an open one. Instant products disburse at once.
 *
 * While loans are not sent to core banking (Settings › lending) nothing is
 * lent: nobody can apply, and nothing is approved. Rejecting still works.
 *
 * A borrower may apply once every document the product asks for is sent. While
 * any is still being checked the application waits (AWAITING_DOCUMENTS) and
 * WaitingApplications moves it on once they are approved.
 */
@Injectable()
export class ApplicationsUseCases {
  private readonly logger = new Logger('Applications');

  constructor(
    @Inject(APPLICATIONS) private readonly applications: ApplicationRepository,
    @Inject(ORIGINATION_QUERIES) private readonly queries: OriginationQueries,
    @Inject(PRODUCTS) private readonly products: ProductRepository,
    @Inject(TERMS) private readonly terms: TermsRepository,
    @Inject(LENDING_LOCKS) private readonly locks: LendingLocks,
    @Inject(DOCUMENT_NUMBERS) private readonly numbers: DocumentNumbers,
    @Inject(BORROWER_NOTIFIER) private readonly notifier: BorrowerNotifier,
    @Inject(STAFF_ALERTS) private readonly staffAlerts: StaffAlerts,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly eligibility: EligibilityService,
    private readonly origination: LoanOrigination,
    private readonly disbursements: Disbursements,
    private readonly identity: BorrowerIdentity,
    private readonly banking: BorrowerBanking,
    private readonly documents: BorrowerDocuments,
    private readonly scoring: ScoringUseCases,
    private readonly settings: LendingSettings,
    private readonly staffNames: StaffNames,
    private readonly audit: LendingAuditTrail,
    private readonly access: StaffAccess,
    private readonly waiting: WaitingApplications,
  ) {}

  private async product(id: string): Promise<LoanProduct> {
    const product = await this.products.findById(id);
    if (!product) throw new ApiError(404, 'Product not found.');
    return product;
  }

  // ── Borrower ──────────────────────────────────────────────────────────────

  /** Eligibility for one product (the bank is asked first if scoring needs it). */
  async check(borrower: EligibilityBorrower, productId: string) {
    await this.banking.prepareForProduct(borrower.id, productId, 'VIEW');
    return this.eligibility.evaluate(borrower, productId);
  }

  async submit(input: {
    borrower: EligibilityBorrower;
    productId: string;
    amount: Cents;
    accountNumber: string;
    acceptedTermsId: string | null;
  }): Promise<SubmitApplicationResult> {
    const actor: LendingActor = { id: input.borrower.phoneNumber, type: 'BORROWER' };
    // Outside the transaction: the bank is not called while the borrower lock is held.
    await this.banking.prepareForProduct(input.borrower.id, input.productId, 'APPLY');

    const created = await this.tx.run(async () => {
      await this.locks.acquire(lockNames.borrower(input.borrower.id));
      const fresh = await this.identity.find(input.borrower.id);
      const eligibility = await this.eligibility.evaluate(fresh, input.productId);
      if (!eligibility.eligible) throw new ApiError(409, eligibility.reason);
      const product = await this.product(input.productId);
      // Documents, under the same lock: every one sent. Those still being checked
      // only make the application wait; no loan is made until they are approved.
      const checklist = await this.documents.productChecklist(fresh.id, documentNeeds(product));
      const toSend = waitingOnBorrower(checklist);
      if (toSend.length) {
        throw new ApiError(409, `Send your documents first: ${describeOutstanding(toSend)}.`);
      }
      const beingChecked = outstandingDocuments(checklist);
      if (input.amount < eligibility.minAmount || input.amount > eligibility.maxAmount) {
        throw new ApiError(
          400,
          `Choose an amount between ${formatMoney(eligibility.minAmount)} and ${formatMoney(eligibility.maxAmount)}.`,
          'amount',
        );
      }
      // Only an account core banking returned for this borrower may receive the money.
      const accounts = await this.banking.accounts(fresh.id);
      if (!accounts.some((a) => a.accountNumber === input.accountNumber)) {
        throw new ApiError(400, 'Choose one of your verified accounts.', 'accountNumber');
      }
      const activeTerms = await this.terms.active(product.providerId);
      if (activeTerms) {
        if (input.acceptedTermsId !== activeTerms.id) {
          throw new ApiError(400, 'Please read and accept the current terms and conditions.', 'acceptTerms');
        }
        await this.applications.acceptTerms(fresh.id, activeTerms.id);
      }
      const requiresReview = product.definition().requiresReview;
      const waiting = beingChecked.length > 0;
      // What the borrower was shown and agreed to: a waiting application becomes a loan on these terms or not at all.
      const agreedTerms = await this.origination.termsFor(product, input.amount);
      const applicationNo = await this.numbers.next('application');
      const application = await this.applications.create({
        applicationNo,
        borrowerId: fresh.id,
        providerId: product.providerId,
        productId: product.id,
        requestedAmount: input.amount,
        score: eligibility.score,
        eligibleAmount: eligibility.maxAmount,
        disbursementAccount: input.accountNumber,
        documentSnapshot: JSON.stringify(waiting ? [] : snapshotOf(checklist)),
        agreedTerms: JSON.stringify(agreedTerms),
        status: waiting ? 'AWAITING_DOCUMENTS' : 'SUBMITTED',
      });
      this.audit.recordOnCommit({
        actorId: actor.id,
        actorType: 'BORROWER',
        action: 'APPLICATION_SUBMITTED',
        entity: 'LoanApplication',
        entityId: application.id,
        details: {
          applicationNo,
          product: product.name,
          amount: centsToDecimal(input.amount),
          score: eligibility.score,
          eligibleAmount: centsToDecimal(eligibility.maxAmount),
          requiresReview,
          ...(waiting ? { waitingForDocuments: beingChecked.map((item) => item.type.name) } : {}),
        },
      });
      let loanId: string | null = null;
      if (!requiresReview && !waiting) {
        const { loan } = await this.origination.createFromApplication(application.id, input.amount, actor);
        loanId = loan.id;
      }
      return { application, loanId, waiting, productName: product.name };
    }, RETRY_DEADLOCKS);

    if (!created.loanId) {
      void this.notifier.notify({
        phone: input.borrower.phoneNumber,
        template: created.waiting ? 'APPLICATION_WAITING_DOCUMENTS' : 'APPLICATION_RECEIVED',
        vars: {
          applicationNo: created.application.applicationNo,
          amount: formatMoney(input.amount, await this.settings.currency()),
        },
        entity: 'LoanApplication',
        entityId: created.application.id,
      });
      if (!created.waiting) {
        // A loan officer decides it: they are told it is waiting.
        void this.staffAlerts.send({
          template: 'APPLICATION_TO_REVIEW',
          vars: {
            applicationNo: created.application.applicationNo,
            amount: formatMoney(input.amount, await this.settings.currency()),
            product: created.productName,
          },
          about: {
            entity: 'LoanApplication',
            entityId: created.application.id,
            providerId: created.application.providerId,
            borrowerId: created.application.borrowerId,
          },
          link: consolePages.application(created.application.id),
        });
      }
      return {
        applicationId: created.application.id,
        applicationNo: created.application.applicationNo,
        status: created.waiting ? 'AWAITING_DOCUMENTS' : 'SUBMITTED',
        loanId: null,
        disbursement: null,
      };
    }
    const disbursement = await this.disbursements.execute(created.loanId, actor);
    return {
      applicationId: created.application.id,
      applicationNo: created.application.applicationNo,
      // A payout the bank did not confirm still made a loan: it is on the books until reconciliation.
      status:
        disbursement === 'SUCCEEDED' || disbursement === 'UNCONFIRMED'
          ? 'DISBURSED'
          : disbursement === 'FAILED'
            ? 'FAILED'
            : 'APPROVED',
      loanId: created.loanId,
      disbursement,
    };
  }

  async cancel(applicationId: string, borrower: { id: string; phoneNumber: string }): Promise<void> {
    await this.tx.run(async () => {
      if (!(await this.applications.cancelIfOpen(applicationId, borrower.id))) {
        throw new ApiError(409, 'This application can no longer be withdrawn.');
      }
      this.audit.recordOnCommit({
        actorId: borrower.phoneNumber,
        actorType: 'BORROWER',
        action: 'APPLICATION_CANCELLED',
        entity: 'LoanApplication',
        entityId: applicationId,
      });
    }, RETRY_DEADLOCKS);
  }

  /**
   * One provider's whole offer to one borrower: what they may borrow, from
   * which product, and how much of their limit is spent. The bank is asked
   * once for the provider, not once per product.
   */
  async providerCredit(borrower: EligibilityBorrower, providerId: string) {
    const numbers = await this.identity.phoneNumbers(borrower);
    const [products, currency] = await Promise.all([
      this.products.visibleTo(numbers, providerId),
      this.settings.currency(),
    ]);
    if (products.some((p) => p.requiresScoring)) {
      await this.banking.prepareForProvider(borrower.id, providerId, 'VIEW');
    }
    const checklists = await this.documents.productChecklists(borrower.id, products.map(documentNeeds));
    const offers = await Promise.all(
      products.map(async (product): Promise<ProductOffer> => {
        const d = product.definition();
        const result = await this.eligibility.evaluate(borrower, product.id);
        const outstanding = outstandingDocuments(checklists.get(product.id) ?? []);
        return {
          id: product.id,
          name: product.name,
          description: d.description,
          minAmount: toCents(d.minAmount),
          maxAmount: toCents(d.maxAmount),
          durationDays: d.durationDays,
          installmentCount: d.installmentCount,
          serviceFee: describeFee(d.serviceFeeType, d.serviceFeeValue),
          interest: describeInterest(d.interestType, d.interestValue, d.interestBasis),
          penalties: d.penaltyRules.map(describePenalty),
          feeRule: { type: d.serviceFeeType, value: d.serviceFeeValue },
          interestRule: { type: d.interestType, value: d.interestValue, basis: d.interestBasis },
          requiresReview: d.requiresReview,
          ceiling: result.limits.ceiling,
          available: result.eligible ? result.maxAmount : 0,
          floor: result.minAmount,
          eligible: result.eligible,
          reason: result.reason,
          reasonCode: result.reasonCode,
          reasonParams: result.reasonParams,
          committed: result.limits.outstandingWithProvider,
          documentsNeeded: outstanding.length,
          documentsWaiting: outstanding.filter((item) => item.status === 'PENDING').length,
        };
      }),
    );
    return {
      providerId,
      currency,
      maxLimit: offers.reduce((best, o) => Math.max(best, o.ceiling), 0),
      available: offers.reduce((best, o) => Math.max(best, o.available), 0),
      // Exposure is provider-wide; early refusals report zero.
      committed: offers.reduce((most, o) => Math.max(most, o.committed), 0),
      offers,
    };
  }

  // ── Staff review ──────────────────────────────────────────────────────────

  async list(
    principal: Principal,
    filter: { status?: string; search?: string; borrowerId?: string },
    page: number,
    pageSize: number,
  ) {
    return this.queries.applications({ ...filter, ...(await this.access.scopeOf(principal)) }, page, pageSize);
  }

  private async findFor(principal: Principal, id: string): Promise<ApplicationRecord> {
    const application = await this.applications.find(id);
    if (!application) throw new ApiError(404, 'Application not found.');
    await this.access.assertRecord(principal, application, 'Application');
    return application;
  }

  /**
   * An application with, while open, today's eligibility and document position;
   * and what holds it: while it waits with every document approved, or while
   * nothing is sent to core banking, so it cannot be approved.
   */
  async detail(principal: Principal, id: string) {
    const application = await this.findFor(principal, id);
    const context = await this.queries.applicationContext(application);
    const waiting = application.status === 'AWAITING_DOCUMENTS';
    const open = application.status === 'SUBMITTED' || waiting;
    let checklist: Awaited<ReturnType<BorrowerDocuments['productChecklist']>> = [];
    let now = null;
    let hold: WaitingHold | null = null;
    if (open) {
      const product = await this.product(application.productId);
      checklist = await this.documents.productChecklist(application.borrowerId, documentNeeds(product));
      await this.banking.prepareForProduct(application.borrowerId, application.productId, 'VIEW');
      now = await this.eligibility.evaluate(context.borrower, application.productId, {
        excludeApplicationId: application.id,
      });
      if (waiting && outstandingDocuments(checklist).length === 0) {
        hold = await this.waiting.holdUp(application, product, now);
      } else if (!waiting && now.reasonCode === 'DISBURSEMENTS_PAUSED') {
        hold = { code: now.reasonCode, reason: now.reason };
      }
    }
    const lapsesAt = waiting
      ? new Date(application.createdAt.getTime() + (await this.settings.applicationWaitDays()) * 86_400_000)
      : null;
    return { application, context, open, checklist, now, lapsesAt, hold: hold && (await this.holdView(principal, hold)) };
  }

  /**
   * A hold as this person may read it. A provider's fund has no branches, so
   * branch staff learn that it is short but not what it holds.
   */
  private async holdView(principal: Principal, hold: WaitingHold) {
    const available =
      hold.code === 'NOT_ENOUGH_FUNDS' && (await this.access.branchesOf(principal)) === null ? hold.available : null;
    return { code: hold.code, reason: hold.reason, available };
  }

  async legacyDocument(principal: Principal, documentId: string) {
    const doc = await this.queries.legacyDocument(documentId);
    if (!doc) throw new ApiError(404, 'Document not found.');
    await this.findFor(principal, doc.applicationId);
    return doc;
  }

  /**
   * The borrower's position is evaluated again as of now; the reviewer can
   * lower the amount but never raise it above what they qualify for today.
   * Refused while nothing is sent to core banking: the loan could not be paid.
   */
  async approve(principal: Principal, id: string, input: { amount: Cents | null; note: string | null }) {
    const header = await this.findFor(principal, id);
    if (!(await this.settings.disbursementsEnabled())) throw new ApiError(409, DISBURSEMENTS_OFF);
    await this.banking.prepareForProduct(header.borrowerId, header.productId, 'APPLY');
    const reviewerName = await this.staffNames.of(principal);
    const actor: LendingActor = { ...staffActorOf(principal), name: reviewerName };

    const loanId = await this.tx.run(async () => {
      await this.locks.acquire(lockNames.borrower(header.borrowerId));
      const application = (await this.applications.find(id))!;
      if (application.status === 'AWAITING_DOCUMENTS') {
        throw new ApiError(
          409,
          'This application is waiting for the borrower’s documents. It moves on by itself once they are approved.',
        );
      }
      if (application.status !== 'SUBMITTED') {
        throw new ApiError(409, `This application is already ${application.status.toLowerCase()}.`);
      }
      const product = await this.product(application.productId);
      // As of now: a document may have expired, or the product may ask for more.
      const documentSnapshot = await this.documents.requireApproved(application.borrowerId, documentNeeds(product), 'REVIEWER');
      const borrower = await this.identity.find(application.borrowerId);
      const eligibility = await this.eligibility.evaluate(borrower, application.productId, {
        excludeApplicationId: application.id,
      });
      if (!eligibility.eligible) throw new ApiError(409, `The borrower no longer qualifies: ${eligibility.reason}`);
      const requested = application.requestedAmount;
      const amount = input.amount ?? requested;
      if (amount > requested) throw new ApiError(400, 'The approved amount cannot exceed the amount requested.', 'amount');
      if (amount > eligibility.maxAmount) {
        throw new ApiError(400, `The borrower qualifies for at most ${formatMoney(eligibility.maxAmount)} today.`, 'amount');
      }
      if (amount < eligibility.minAmount) {
        throw new ApiError(400, `The amount is below the product minimum of ${formatMoney(eligibility.minAmount)}.`, 'amount');
      }
      await this.applications.recordReview(application.id, {
        reviewerId: principal.userId,
        reviewerName,
        note: input.note,
        // The loan is granted now, on the documents approved now.
        documentSnapshot: JSON.stringify(documentSnapshot),
      });
      const { loan } = await this.origination.createFromApplication(application.id, amount, actor);
      this.audit.recordOnCommit({
        actorId: principal.userId,
        actorName: reviewerName,
        action: 'APPLICATION_APPROVED',
        entity: 'LoanApplication',
        entityId: application.id,
        details: { applicationNo: application.applicationNo, amount: centsToDecimal(amount), note: input.note },
      });
      return loan.id;
    }, RETRY_DEADLOCKS);
    const disbursement = await this.disbursements.execute(loanId, actor);
    return { loanId, disbursement };
  }

  async reject(principal: Principal, id: string, reason: string): Promise<void> {
    const application = await this.findFor(principal, id);
    const reviewerName = await this.staffNames.of(principal);
    await this.tx.run(async () => {
      const claimed = await this.applications.rejectIfOpen(id, {
        reviewerId: principal.userId,
        reviewerName,
        reason,
      });
      if (!claimed) throw new ApiError(409, 'This application has already been decided.');
      this.audit.recordOnCommit({
        actorId: principal.userId,
        actorName: reviewerName,
        action: 'APPLICATION_REJECTED',
        entity: 'LoanApplication',
        entityId: id,
        details: { applicationNo: application.applicationNo, reason },
      });
    }, RETRY_DEADLOCKS);
    const borrower = await this.identity.find(application.borrowerId);
    void this.notifier.notify({
      phone: borrower.phoneNumber,
      template: 'APPLICATION_REJECTED',
      vars: { applicationNo: application.applicationNo, reason: reason.trim() },
      entity: 'LoanApplication',
      entityId: id,
      providerId: application.providerId,
    });
  }

  /**
   * A score preview for staff: a draft or the stored model, against a
   * borrower's real figures (by phone) or typed values, showing exactly which
   * rule each parameter matched.
   */
  async scorePreview(
    principal: Principal,
    providerId: string,
    input: { parameters?: ScoringParameterDraft[]; phone?: string; values?: Record<string, unknown> },
  ) {
    await this.scoring.assertProvider(principal, providerId);
    const parameters = input.parameters
      ? await this.scoring.prepareModel(providerId, input.parameters)
      : await this.eligibility.scoringModel(providerId);
    let values: Record<string, unknown> = {};
    if (input.phone) {
      const phone = parseEthiopianMobile(input.phone);
      if (!phone) throw new ApiError(400, 'Enter a valid phone number.', 'phone');
      const borrower = await this.identity.resolveByPhone(phone);
      const usesBank = parameters.some((p) => p.rules.some((r) => CORE_BANKING_FIELD_KEYS.has(normalizeFieldName(r.field))));
      if (borrower && usesBank) await this.banking.refreshProfile(borrower.id);
      values = (await this.eligibility.features({ id: borrower?.id ?? '__none__', phoneNumber: phone }, providerId)).values;
    } else if (input.values) {
      values = input.values;
    }
    return { ...scoreBorrower(parameters, values), values };
  }
}
