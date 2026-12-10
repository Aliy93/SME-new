import { Inject, Injectable, Logger } from '@nestjs/common';
import { today } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { parseDocumentSnapshot } from '#modules/lending/domain/document-requirements.js';
import type { Cents } from '#modules/lending/domain/money.js';
import { LendingEnvironment } from '#modules/lending/kernel/application/lending-environment.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import { BorrowerBanking } from '#modules/lending/borrowers/application/bank-accounts.service.js';
import { SmsCampaigns } from '#modules/lending/campaigns/application/sms-campaigns.use-cases.js';
import {
  BorrowerDocuments,
  type DocumentSubmission,
} from '#modules/lending/borrowers/application/borrower-documents.service.js';
import { BorrowerIdentity } from '#modules/lending/borrowers/application/borrower-identity.service.js';
import { BorrowerUploads } from '#modules/lending/borrowers/application/borrower-uploads.service.js';
import {
  accountInUse,
  type BorrowerAccountRecord,
  type BorrowerRecord,
} from '#modules/lending/borrowers/domain/borrower.js';
import { borrowerView, waitingOnBorrower } from '#modules/lending/borrowers/domain/document-checklist.js';
import { ProductsUseCases } from '#modules/lending/catalogue/application/products.use-cases.js';
import { PRODUCTS, TERMS, type ProductRepository, type TermsRepository } from '#modules/lending/catalogue/domain/catalogue.repositories.js';
import { ApplicationsUseCases } from '#modules/lending/origination/application/applications.use-cases.js';
import { documentNeeds } from '#modules/lending/origination/application/document-needs.js';
import { OPEN_APPLICATION_STATUSES } from '#modules/lending/domain/types.js';
import { REPAYMENTS, type RepaymentRepository } from '#modules/lending/servicing/application/ports/repayment.repository.js';
import { WalletPayments } from '#modules/lending/servicing/application/wallet-payments.service.js';
import { buildLoanView } from '#modules/lending/servicing/domain/loan-view.js';
import { BORROWER_APP_QUERIES, type BorrowerAppQueries } from './ports/borrower-app-queries.port.js';

/** The amount an offer's cost example is worked out for (ETB 1,000), within the product's limits. */
const EXAMPLE_AMOUNT: Cents = 100_000;
/** How long a worked-out example is reused. Price changes go through a checker, so minutes are plenty. */
const EXAMPLE_TTL_MS = 5 * 60_000;
const EXAMPLE_CACHE_SIZE = 500;

export interface CostExample {
  amount: Cents;
  totalRepayable: Cents;
}

/** The example amount for an offer: ETB 1,000, moved inside the product's limits. */
export function exampleAmount(minAmount: Cents, maxAmount: Cents): Cents {
  return Math.min(Math.max(EXAMPLE_AMOUNT, minAmount), maxAmount);
}

export interface BorrowerSession {
  borrower: BorrowerRecord;
  isTest: boolean;
  superAppToken: string;
}

/**
 * The borrower app's API surface: everything is scoped to the borrower in
 * the signed session. Composes the catalogue, borrowers, origination and
 * servicing features; holds no rules of its own.
 */
@Injectable()
export class BorrowerAppUseCases {
  private readonly logger = new Logger('BorrowerApp');
  /** Cost examples by product, amount and business day (each one is a full quote). */
  private readonly examples = new Map<string, { value: CostExample; expires: number }>();

  constructor(
    @Inject(BORROWER_APP_QUERIES) private readonly queries: BorrowerAppQueries,
    @Inject(PRODUCTS) private readonly productRepository: ProductRepository,
    @Inject(TERMS) private readonly terms: TermsRepository,
    @Inject(REPAYMENTS) private readonly repayments: RepaymentRepository,
    private readonly identity: BorrowerIdentity,
    private readonly banking: BorrowerBanking,
    private readonly campaigns: SmsCampaigns,
    private readonly documents: BorrowerDocuments,
    private readonly catalogue: ProductsUseCases,
    private readonly applications: ApplicationsUseCases,
    private readonly payments: WalletPayments,
    private readonly settings: LendingSettings,
    private readonly environment: LendingEnvironment,
    private readonly uploads: BorrowerUploads,
  ) {}

  /** What the sign-in screen and app chrome show (public). */
  async branding() {
    const [name, logo, supportPhone, currency, formats] = await Promise.all([
      this.settings.platformName(),
      this.settings.platformLogo(),
      this.settings.supportPhone(),
      this.settings.currency(),
      this.settings.moneyFormat(),
    ]);
    return {
      name: name || 'SME Lending',
      logo: logo || null,
      supportPhone: supportPhone || null,
      currency,
      formats,
      testLoginEnabled: this.environment.testLoginEnabled,
    };
  }

  async me(s: BorrowerSession) {
    const summary = await this.queries.loanSummary(s.borrower.id);
    const openLoans = (summary.byStatus.ACTIVE ?? 0) + (summary.byStatus.PENDING_DISBURSEMENT ?? 0);
    return {
      phoneNumber: s.borrower.phoneNumber,
      fullName: s.borrower.fullName,
      isNpl: s.borrower.isNpl,
      isTest: s.isTest,
      openLoans,
    };
  }

  /** The home screen: lenders, open loans, applications under review or waiting for documents, accounts. */
  async home(s: BorrowerSession) {
    const numbers = await this.identity.phoneNumbers(s.borrower);
    const [providers, loans, pending, accounts] = await Promise.all([
      this.queries.providers(numbers),
      this.queries.loans(s.borrower.id, { open: true, take: 50 }),
      this.queries.applications(s.borrower.id, { statuses: OPEN_APPLICATION_STATUSES, take: 50 }),
      this.banking.accounts(s.borrower.id),
    ]);
    const holds = await this.repaymentHolds(loans.map((row) => row.loan.id));
    const views = loans.map((row) => ({
      ...buildLoanView(row.loan, row),
      providerId: row.loan.providerId,
      ...holds(row.loan.id),
    }));
    return {
      providers: providers.map((p) => ({ ...p, openLoans: views.filter((l) => l.providerId === p.id).length })),
      loans: views,
      pending: pending.map((a) => ({
        id: a.id,
        productName: a.productName,
        providerId: a.providerId,
        amount: a.requestedAmount,
        status: a.status,
      })),
      accounts: withChoice(accounts),
    };
  }

  async profile(s: BorrowerSession) {
    const [accounts, summary, documents, supportPhone, offersBySms] = await Promise.all([
      this.banking.accounts(s.borrower.id),
      this.queries.loanSummary(s.borrower.id),
      this.documents.profileChecklist(s.borrower.id),
      this.settings.supportPhone(),
      this.campaigns.acceptsOffers(s.borrower.id),
    ]);
    return {
      accounts: withChoice(accounts).map((a, i) => ({
        ...a,
        source: accounts[i]!.source,
        verifiedAt: accounts[i]!.verifiedAt,
      })),
      loansByStatus: summary.byStatus,
      borrowed: summary.borrowed,
      documents: documents.map(borrowerView),
      supportPhone: supportPhone || null,
      offersBySms,
    };
  }

  /** The borrower's own choice about offers by SMS. */
  setOffers(s: BorrowerSession, accepts: boolean): Promise<void> {
    return this.campaigns.setOffers(s.borrower.id, accepts, { id: s.borrower.phoneNumber, type: 'BORROWER' });
  }

  async productList(s: BorrowerSession) {
    const numbers = await this.identity.phoneNumbers(s.borrower);
    const products = await this.productRepository.visibleTo(numbers);
    // Lenders in their display order (the query's), products by name within each.
    const ordered = await this.queries.providers(numbers);
    const rank = new Map(ordered.map((p, i) => [p.id, i]));
    const providers = new Map(ordered.map((p) => [p.id, p]));
    return products
      .filter((p) => rank.has(p.providerId))
      .sort((a, b) => (rank.get(a.providerId) ?? 0) - (rank.get(b.providerId) ?? 0) || a.name.localeCompare(b.name))
      .map((p) => ({ product: p, provider: providers.get(p.providerId) ?? null }));
  }

  /** The decision and limit (the score breakdown is for staff), with what applying needs. */
  async eligibility(s: BorrowerSession, productId: string) {
    const result = await this.applications.check(s.borrower, productId);
    const product = await this.productRepository.findById(productId);
    const [terms, accepted, accounts, checklist, reviewHours] = await Promise.all([
      product ? this.terms.active(product.providerId) : Promise.resolve(null),
      this.queries.acceptedTerms(s.borrower.id),
      this.banking.accounts(s.borrower.id),
      // Asked only of a borrower who qualifies: nobody gathers papers for a loan they cannot have.
      result.eligible && product
        ? this.documents.productChecklist(s.borrower.id, documentNeeds(product))
        : Promise.resolve([]),
      this.settings.documentReviewHours(),
    ]);
    return {
      eligible: result.eligible,
      reason: result.reason,
      reasonCode: result.reasonCode,
      reasonParams: result.reasonParams,
      // What the borrower is applying for, and whether a loan officer decides first.
      product: product ? { name: product.name, requiresReview: product.definition().requiresReview } : null,
      minAmount: result.minAmount,
      maxAmount: result.maxAmount,
      documents: checklist.map(borrowerView),
      documentsReady: checklist.every((d) => d.satisfied),
      // Applying needs every document sent; those still being checked only make the application wait.
      documentsSent: waitingOnBorrower(checklist).length === 0,
      reviewHours,
      terms: terms
        ? { id: terms.id, version: terms.version, content: terms.content, alreadyAccepted: accepted.includes(terms.id) }
        : null,
      accounts: withChoice(accounts),
    };
  }

  quote(productId: string, amount: Cents) {
    return this.catalogue.quote(productId, amount, { activeOnly: true });
  }

  async providerCredit(s: BorrowerSession, providerId: string) {
    const numbers = await this.identity.phoneNumbers(s.borrower);
    if (!(await this.queries.providers(numbers)).some((p) => p.id === providerId)) {
      throw new ApiError(404, 'Lender not found.');
    }
    const credit = await this.applications.providerCredit(s.borrower, providerId);
    const offers = await Promise.all(
      credit.offers.map(async (offer) => ({ ...offer, example: await this.costExample(offer) })),
    );
    return { ...credit, offers };
  }

  /**
   * What a round amount costs in money ("borrow 1,000, repay 1,057.50"), so
   * an offer can lead with birr instead of daily rates. Null when the product
   * cannot be quoted. Kept for a few minutes per product, amount and day, so a
   * busy home screen does not run a full quote per offer on every visit; a
   * failed quote is not kept.
   */
  private async costExample(offer: { id: string; minAmount: Cents; maxAmount: Cents }): Promise<CostExample | null> {
    const amount = exampleAmount(offer.minAmount, offer.maxAmount);
    const key = `${offer.id}:${amount}:${today()}`;
    const cached = this.examples.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;
    try {
      const quote = await this.catalogue.quote(offer.id, amount, { activeOnly: true });
      const value = { amount, totalRepayable: quote.totalRepayable };
      this.examples.delete(key);
      this.examples.set(key, { value, expires: Date.now() + EXAMPLE_TTL_MS });
      // Oldest first: a Map keeps insertion order.
      if (this.examples.size > EXAMPLE_CACHE_SIZE) this.examples.delete(this.examples.keys().next().value!);
      return value;
    } catch (error) {
      this.logger.warn({ err: error, productId: offer.id }, 'Cost example failed');
      return null;
    }
  }

  apply(s: BorrowerSession, input: { productId: string; amount: Cents; accountNumber: string; acceptedTermsId: string | null }) {
    return this.applications.submit({ borrower: s.borrower, ...input });
  }

  applicationList(s: BorrowerSession) {
    return this.queries.applications(s.borrower.id, { take: 50 });
  }

  async application(s: BorrowerSession, id: string) {
    const application = await this.queries.application(s.borrower.id, id);
    if (!application) throw new ApiError(404, 'Application not found.');
    const waiting = application.status === 'AWAITING_DOCUMENTS';
    const product = waiting ? await this.productRepository.findById(application.productId) : null;
    const [checklist, waitDays, reviewHours] = await Promise.all([
      // While it waits: where each document stands, with the way to send one again.
      product ? this.documents.productChecklist(s.borrower.id, documentNeeds(product)) : Promise.resolve([]),
      this.settings.applicationWaitDays(),
      this.settings.documentReviewHours(),
    ]);
    return {
      ...application,
      reviewNote: shownReason(application.status, application.reviewNote),
      // Which of their documents the decision relied on — names and versions, nothing more.
      documents: parseDocumentSnapshot(application.documentSnapshot).map((d) => ({ name: d.name, version: d.version })),
      checklist: checklist.map(borrowerView),
      lapsesAt: waiting ? new Date(application.createdAt.getTime() + waitDays * 86_400_000) : null,
      reviewHours,
    };
  }

  cancel(s: BorrowerSession, id: string) {
    return this.applications.cancel(id, s.borrower);
  }

  /**
   * Why each loan takes no wallet payment for now, if it does not.
   * `payoutUnconfirmed`: the bank is still checking the money arrived;
   * `staffRepaymentPending`: a repayment made at the bank waits for approval.
   */
  private async repaymentHolds(loanIds: readonly string[]) {
    const [unconfirmed, pending] = await Promise.all([
      this.queries.unconfirmedPayouts(loanIds),
      this.payments.staffRepaymentsPending(loanIds),
    ]);
    return (loanId: string) => ({
      payoutUnconfirmed: unconfirmed.has(loanId),
      staffRepaymentPending: pending.has(loanId),
    });
  }

  /** The borrower's loans, each with what holds its repayment. */
  async loans(s: BorrowerSession) {
    const rows = await this.queries.loans(s.borrower.id, { take: 50 });
    const holds = await this.repaymentHolds(rows.map((row) => row.loan.id));
    return rows.map((row) => ({ ...buildLoanView(row.loan, row), ...holds(row.loan.id) }));
  }

  async loan(s: BorrowerSession, loanId: string) {
    const row = await this.queries.loan(s.borrower.id, loanId);
    if (!row) throw new ApiError(404, 'Loan not found.');
    const [repayments, pendingPayment, holds] = await Promise.all([
      this.repayments.forLoan(row.loan.id),
      this.payments.pendingPayment(row.loan.id),
      this.repaymentHolds([row.loan.id]),
    ]);
    return {
      view: { ...buildLoanView(row.loan, row), ...holds(row.loan.id) },
      repayments,
      pendingPayment,
    };
  }

  repay(s: BorrowerSession, loanId: string, amount: Cents) {
    return this.payments.start({
      borrower: s.borrower,
      superAppToken: s.superAppToken,
      isTest: s.isTest,
      loanId,
      amount,
    });
  }

  /** The borrower's wallet payment still in flight, with what the waiting screen shows. */
  async pendingPayment(s: BorrowerSession) {
    const pending = await this.payments.pendingPaymentOf(s.borrower.id);
    if (!pending) return null;
    const row = await this.queries.loan(s.borrower.id, pending.loanId);
    if (!row) return null;
    const view = buildLoanView(row.loan, row);
    return {
      ...pending,
      loanNumber: view.loanNumber,
      currency: view.currency,
      productName: row.productName,
      providerName: row.providerName,
    };
  }

  async payment(s: BorrowerSession, transactionId: string) {
    const payment = await this.queries.payment(s.borrower.id, transactionId);
    if (!payment) throw new ApiError(404, 'Payment not found.');
    return payment;
  }

  async documentList(s: BorrowerSession) {
    return (await this.documents.profileChecklist(s.borrower.id)).map(borrowerView);
  }

  /**
   * A document: a typed value, a file sent whole (older app copies), or a file
   * sent in pieces (`uploadId`), put together and checked first. The pieces are
   * dropped once the document is stored; a refused submission keeps them, so
   * it can be sent again without the file.
   */
  async submitDocument(s: BorrowerSession, input: DocumentSubmission & { uploadId: string | null }) {
    const { uploadId, ...submission } = input;
    const file = uploadId ? await this.uploads.assemble(s.borrower.id, uploadId) : submission.file;
    const result = await this.documents.submit(s.borrower, { ...submission, file, value: file ? null : submission.value });
    if (uploadId) await this.uploads.discard(s.borrower.id, uploadId);
    return result;
  }

  startUpload(s: BorrowerSession, input: { fileName: string; size: number; sha256: string | null }) {
    return this.uploads.start(s.borrower.id, input);
  }

  uploadPart(s: BorrowerSession, uploadId: string, index: number, content: string) {
    return this.uploads.putPart(s.borrower.id, uploadId, index, content);
  }

  accounts(s: BorrowerSession) {
    return this.banking.accounts(s.borrower.id);
  }

  /**
   * Refreshes the verified accounts, and the name on them, by the phone
   * number in the session — never by a number the client sends.
   */
  async refreshAccounts(s: BorrowerSession, meta: { ipAddress: string | null; userAgent: string | null }) {
    let lookup;
    try {
      lookup = await this.banking.lookup(s.borrower.phoneNumber);
    } catch (error) {
      this.logger.error({ err: error }, 'Account lookup failed');
      throw new ApiError(502, 'We could not reach the bank to load your accounts. Please try again.');
    }
    const { fullName } = await this.banking.applyLookup(s.borrower, lookup, { reason: 'BORROWER_REFRESH', ...meta });
    // The stored accounts: a choice made before stays while the bank still lists that account.
    return { fullName, accounts: withChoice(await this.banking.accounts(s.borrower.id)) };
  }

  /** The account loans are paid into and scoring reads (see BorrowerBanking.chooseAccount). */
  chooseAccount(s: BorrowerSession, accountNumber: string, meta: { ipAddress: string | null; userAgent: string | null }) {
    return this.banking.chooseAccount(s.borrower, accountNumber, meta);
  }
}

/** The reason a borrower is shown: why it was rejected, or why it closed while waiting. */
export function shownReason(status: string, note: string | null): string | null {
  return status === 'REJECTED' || status === 'LAPSED' ? note : null;
}

/**
 * Accounts as the app shows them: `chosen` marks the one in use, the account the
 * borrower chose or their only one. None is marked while they hold several and
 * have not chosen: the app then asks them to.
 */
export function withChoice(accounts: readonly BorrowerAccountRecord[]) {
  const inUse = accountInUse(accounts);
  return accounts.map((a) => ({
    accountNumber: a.accountNumber,
    accountName: a.accountName,
    chosen: a === inUse,
  }));
}
