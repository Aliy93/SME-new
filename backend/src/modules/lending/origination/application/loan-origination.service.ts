import { Inject, Injectable } from '@nestjs/common';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import { today, type Day } from '#modules/lending/domain/business-date.js';
import { openLoan } from '#modules/lending/domain/engine.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import { centsToDecimal, toCents, type Cents } from '#modules/lending/domain/money.js';
import { buildTerms, compileTerms, parseTerms, type LoanTerms } from '#modules/lending/domain/terms.js';
import type { LendingActor } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  DOCUMENT_NUMBERS,
  type DocumentNumbers,
} from '#modules/lending/kernel/application/ports/document-numbers.port.js';
import {
  LENDING_LOCKS,
  type LendingLocks,
} from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import {
  PRODUCTS,
  PROVIDERS,
  TAX_RULES,
  type ProductRepository,
  type ProviderRepository,
  type TaxRuleRepository,
} from '#modules/lending/catalogue/domain/catalogue.repositories.js';
import type { LoanProduct } from '#modules/lending/catalogue/domain/product.entity.js';
import { LedgerPosting } from '#modules/lending/ledger/application/ledger-posting.service.js';
import { LOANS, type LoanRepository } from '#modules/lending/servicing/application/ports/loan.repository.js';
import {
  REPAYMENTS,
  type RepaymentRepository,
} from '#modules/lending/servicing/application/ports/repayment.repository.js';
import { stateOf, type LoanRecord } from '#modules/lending/servicing/domain/loan.js';
import { APPLICATIONS, type ApplicationRepository } from './ports/application.repository.js';
import {
  DISBURSEMENT_ATTEMPTS,
  type AttemptOutcome,
  type DisbursementAttemptRepository,
} from './ports/disbursement-attempt.repository.js';

/**
 * From an approved application to a loan on the books. Creating the loan only
 * reserves the principal against the provider's fund: nothing is posted and
 * nothing accrues until core banking confirms the money moved (the previous
 * system booked and charged interest first, and left borrowers owing on
 * transfers that failed).
 */
@Injectable()
export class LoanOrigination {
  constructor(
    @Inject(APPLICATIONS) private readonly applications: ApplicationRepository,
    @Inject(DISBURSEMENT_ATTEMPTS) private readonly attempts: DisbursementAttemptRepository,
    @Inject(LOANS) private readonly loans: LoanRepository,
    @Inject(REPAYMENTS) private readonly repayments: RepaymentRepository,
    @Inject(PRODUCTS) private readonly products: ProductRepository,
    @Inject(PROVIDERS) private readonly providers: ProviderRepository,
    @Inject(TAX_RULES) private readonly taxes: TaxRuleRepository,
    @Inject(LENDING_LOCKS) private readonly locks: LendingLocks,
    @Inject(DOCUMENT_NUMBERS) private readonly numbers: DocumentNumbers,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly ledger: LedgerPosting,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
  ) {}

  private record(actor: LendingActor, action: string, loanId: string, details: unknown) {
    this.audit.recordOnCommit({
      actorId: actor.id,
      actorName: actor.name,
      actorType: actor.type,
      action,
      entity: 'Loan',
      entityId: loanId,
      details,
    });
  }

  /**
   * The terms a loan of this amount is granted on today: the product's price
   * and the active taxes. What the borrower agrees to when applying, and what
   * the loan copies when it is made.
   */
  async termsFor(product: LoanProduct, principal: Cents): Promise<LoanTerms> {
    const [taxes, currency] = await Promise.all([this.taxes.active(), this.settings.currency()]);
    return buildTerms(product.definition(), principal, taxes.map((t) => t.details()), currency);
  }

  /** A loan awaiting disbursement, with its first attempt queued. In the caller's transaction. */
  createFromApplication(applicationId: string, principal: Cents, actor: LendingActor) {
    return this.tx.run(async () => {
      const application = await this.applications.find(applicationId);
      if (!application) throw new ApiError(404, 'Application not found.');
      if (application.status !== 'SUBMITTED') {
        throw new ApiError(409, `This application is already ${application.status.toLowerCase()}.`);
      }
      const [provider, product] = await Promise.all([
        this.providers.findById(application.providerId),
        this.products.findById(application.productId),
      ]);
      if (!provider || provider.status !== 'ACTIVE') {
        throw new ApiError(409, 'The provider is not currently lending.');
      }
      if (!product) throw new ApiError(404, 'Product not found.');
      const definition = product.definition();
      if (principal < toCents(definition.minAmount) || principal > toCents(definition.maxAmount)) {
        throw new ApiError(400, 'The amount is outside the product limits.');
      }

      await this.locks.acquire(lockNames.providerFunds(application.providerId));
      const funds = await this.ledger.fundPosition(application.providerId);
      if (principal > funds.available) {
        throw new ApiError(409, 'The provider does not have enough available funds for this loan right now.');
      }

      const terms = await this.termsFor(product, principal);
      // Compiling proves the snapshot is usable before anything is written.
      openLoan(compileTerms(terms), today());

      const loanNumber = await this.numbers.next('loan');
      const loan = await this.loans.createPending({
        loanNumber,
        applicationId: application.id,
        borrowerId: application.borrowerId,
        providerId: application.providerId,
        productId: application.productId,
        principal,
        terms: JSON.stringify(terms),
        disbursementAccount: application.disbursementAccount,
        score: application.score,
      });
      await this.loans.adjustReservedFunds(application.providerId, principal);
      const attempt = await this.attempts.create({
        loanId: loan.id,
        attemptNo: 1,
        requestId: globalThis.crypto.randomUUID(),
        creditAccount: application.disbursementAccount,
        amount: principal,
        providerCode: provider.code,
      });
      await this.applications.markApproved(application.id, principal, loan.id);
      this.record(actor, 'LOAN_CREATED', loan.id, {
        loanNumber,
        applicationNo: application.applicationNo,
        principal: centsToDecimal(principal),
        product: definition.code,
      });
      return { loan, attempt };
    }, RETRY_DEADLOCKS);
  }

  private async lockAttempt(attemptId: string) {
    const header = await this.attempts.find(attemptId);
    if (!header) throw new ApiError(404, 'Disbursement attempt not found.');
    const loanHeader = await this.loans.find(header.loanId);
    if (!loanHeader) throw new ApiError(404, 'Loan not found.');
    await this.locks.acquire(lockNames.providerFunds(loanHeader.providerId));
    await this.locks.acquire(lockNames.loan(header.loanId));
    const attempt = (await this.attempts.find(attemptId))!;
    const loan = (await this.loans.find(attempt.loanId))!;
    return { attempt, loan };
  }

  /** Core banking confirmed the transfer: the loan goes on the books from `businessDay`. */
  confirm(attemptId: string, outcome: AttemptOutcome, actor: LendingActor, businessDay: Day = today()): Promise<LoanRecord> {
    return this.tx.run(async () => {
      const { attempt, loan } = await this.lockAttempt(attemptId);
      if (attempt.status === 'SUCCEEDED' && loan.status !== 'PENDING_DISBURSEMENT') return loan;
      if (loan.status !== 'PENDING_DISBURSEMENT' || !['SENT', 'UNKNOWN', 'PENDING'].includes(attempt.status)) {
        throw new ApiError(
          409,
          `This disbursement cannot be confirmed (loan ${loan.status}, attempt ${attempt.status}).`,
        );
      }
      const compiled = compileTerms(parseTerms(loan.terms));
      const { state, charges } = openLoan(compiled, businessDay);
      const principal = compiled.principal;
      const journal = await this.ledger.post({
        providerId: loan.providerId,
        loanId: loan.id,
        businessDay,
        type: 'DISBURSEMENT',
        description: `Disbursement of ${loan.loanNumber}${outcome.reference ? ` (CBS ${outcome.reference})` : ''}`,
        idempotencyKey: `DISBURSEMENT:${loan.id}`,
        createdById: actor.id,
        lines: [
          { account: 'LOANS_RECEIVABLE', debit: principal, memo: 'Principal' },
          { account: 'CASH', credit: principal, memo: 'Paid out' },
          { account: 'FEE_RECEIVABLE', debit: charges.fee, memo: 'Service fee' },
          { account: 'FEE_INCOME', credit: charges.fee },
          { account: 'TAX_RECEIVABLE', debit: charges.taxOnFee, memo: 'Tax on service fee' },
          { account: 'TAX_PAYABLE', credit: charges.taxOnFee },
        ],
      });
      await this.loans.createInstallments(
        loan.id,
        state.installments.map((i) => ({ number: i.number, dueDay: i.dueDay, principalDue: i.principalDue })),
      );
      await this.loans.saveState(loan, null, state, {
        disbursementDay: businessDay,
        maturityDay: state.maturityDay,
      });
      await this.loans.adjustReservedFunds(loan.providerId, -principal);
      await this.attempts.complete(attempt.id, 'SUCCEEDED', outcome, actor.type === 'ADMIN' ? actor.id : null);
      await this.applications.setStatus(loan.applicationId, 'DISBURSED');
      this.record(actor, 'LOAN_DISBURSED', loan.id, {
        loanNumber: loan.loanNumber,
        journalNo: journal.journalNo,
        reference: outcome.reference,
        fee: centsToDecimal(charges.fee),
        taxOnFee: centsToDecimal(charges.taxOnFee),
      });
      return (await this.loans.find(loan.id))!;
    }, RETRY_DEADLOCKS);
  }

  /**
   * Why a confirmed payout cannot be taken back, or null when it can: only
   * while nothing is repaid on the loan (repayments are reversed first, a
   * credit is refunded first) and the loan is still running.
   */
  async payoutReversalProblem(loan: LoanRecord): Promise<string | null> {
    if (loan.status !== 'ACTIVE') return 'Only an active loan’s payout can be reversed.';
    if (loan.creditBalance > 0) return 'Refund the overpayment held on this loan first.';
    const posted = (await this.repayments.forLoan(loan.id)).filter((r) => r.status === 'POSTED');
    if (posted.length) return 'Reverse the repayments of this loan first.';
    if (!(await this.attempts.confirmed(loan.id))) return 'This loan has no payout the bank confirmed.';
    return null;
  }

  /**
   * The bank returned a payout it had confirmed: the loan leaves the books as
   * if it had not been paid out. One journal mirrors what all of the loan's
   * journals add up to (principal, fee, tax and the charges accrued since), so
   * every balance it touched is back where it was.
   */
  reversePayout(
    loanId: string,
    input: { reference: string; reason: string },
    actor: LendingActor,
  ): Promise<{ loan: LoanRecord; journalNo: string | null }> {
    return this.tx.run(async () => {
      const header = await this.loans.find(loanId);
      if (!header) throw new ApiError(404, 'Loan not found.');
      await this.locks.acquire(lockNames.providerFunds(header.providerId));
      await this.locks.acquire(lockNames.loan(loanId));
      const loan = (await this.loans.find(loanId))!;
      const problem = await this.payoutReversalProblem(loan);
      if (problem) throw new ApiError(409, problem);
      const attempt = (await this.attempts.confirmed(loan.id))!;

      const journal = await this.ledger.reverseLoan(loan, {
        businessDay: today(),
        description: `Payout of ${loan.loanNumber} returned by the bank (${input.reference}): ${input.reason}`.slice(0, 500),
        createdById: actor.id,
        idempotencyKey: `REVERSAL:PAYOUT:${loan.id}`,
      });
      const before = stateOf(loan);
      await this.loans.saveState(loan, before, {
        ...before,
        principal: 0,
        interest: 0,
        fee: 0,
        penalty: 0,
        tax: 0,
        interestAccrued: 0,
        feeCharged: 0,
        penaltyAccrued: 0,
        taxAccrued: 0,
        maxDaysPastDue: 0,
        installments: before.installments.map((i) => ({ ...i, principalDue: i.principalDue, penaltyAccrued: 0 })),
      });
      await this.loans.setStatus(loan.id, 'REVERSED', new Date());
      await this.loans.refreshNplFlags(loan.borrowerId);
      await this.attempts.markReversed(attempt.id, {
        reference: input.reference,
        note: input.reason,
        resolvedById: actor.type === 'ADMIN' ? actor.id : null,
      });
      await this.applications.setStatus(loan.applicationId, 'FAILED');
      this.record(actor, 'LOAN_PAYOUT_REVERSED', loan.id, {
        loanNumber: loan.loanNumber,
        journalNo: journal?.journalNo ?? null,
        returnReference: input.reference,
        payoutReference: attempt.cbsReference,
        reason: input.reason,
      });
      return { loan: (await this.loans.find(loan.id))!, journalNo: journal?.journalNo ?? null };
    }, RETRY_DEADLOCKS);
  }

  /** Core banking refused the transfer: release the funds; nothing is owed. */
  fail(attemptId: string, outcome: AttemptOutcome, actor: LendingActor): Promise<LoanRecord> {
    return this.tx.run(async () => {
      const { attempt, loan } = await this.lockAttempt(attemptId);
      if (loan.status !== 'PENDING_DISBURSEMENT' || !['SENT', 'UNKNOWN', 'PENDING'].includes(attempt.status)) {
        throw new ApiError(
          409,
          `This disbursement cannot be marked failed (loan ${loan.status}, attempt ${attempt.status}).`,
        );
      }
      await this.attempts.complete(attempt.id, 'FAILED', outcome, actor.type === 'ADMIN' ? actor.id : null);
      await this.loans.setStatus(loan.id, 'DISBURSEMENT_FAILED', new Date());
      await this.loans.adjustReservedFunds(loan.providerId, -loan.principalAmount);
      await this.applications.setStatus(loan.applicationId, 'FAILED');
      this.record(actor, 'LOAN_DISBURSEMENT_FAILED', loan.id, {
        loanNumber: loan.loanNumber,
        httpStatus: outcome.httpStatus,
        error: outcome.errorMessage,
      });
      return loan;
    }, RETRY_DEADLOCKS);
  }
}
