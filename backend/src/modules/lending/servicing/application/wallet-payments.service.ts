import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import { today, type Day } from '#modules/lending/domain/business-date.js';
import { accrue, totalOutstanding, type LoanState } from '#modules/lending/domain/engine.js';
import { ApiError, ReferenceTakenError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import { centsToDecimal, formatMoney, toCents, type Cents } from '#modules/lending/domain/money.js';
import { ApprovalUseCases } from '#modules/approvals/application/approval.use-cases.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';
import { normalizeReference } from '#modules/lending/domain/payment-reference.js';
import { PAYMENT_WINDOW_MINUTES } from '#modules/lending/domain/payment-window.js';
import { unwrapSuperAppToken } from '#modules/lending/domain/super-app-token.js';
import { compileTerms, parseTerms } from '#modules/lending/domain/terms.js';
import type { LendingActor } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  BORROWER_NOTIFIER,
  type BorrowerNotifier,
} from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import {
  LENDING_LOCKS,
  type LendingLocks,
} from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import {
  PAYMENT_GATEWAY,
  type PaymentGateway,
} from '#modules/lending/kernel/application/ports/payment-gateway.port.js';
import { SUPER_APP, type SuperApp } from '#modules/lending/kernel/application/ports/super-app.port.js';
import {
  PROVIDERS,
  type ProviderRepository,
} from '#modules/lending/catalogue/domain/catalogue.repositories.js';
import { LedgerPosting } from '#modules/lending/ledger/application/ledger-posting.service.js';
import { owedOf, stateOf, type LoanRecord } from '../domain/loan.js';
import { LoanBook } from './loan-book.service.js';
import { LOANS, type LoanRepository } from './ports/loan.repository.js';
import {
  PAYMENT_INTENTS,
  type PaymentIntentRecord,
  type PaymentIntentRepository,
} from './ports/payment-intent.repository.js';
import { SERVICING_ACTIONS } from './servicing-actions.js';

export interface StartRepaymentResult {
  transactionId: string;
  status: 'PENDING' | 'COMPLETED';
  paymentToken: string | null;
  receiptNo: string | null;
  /** When a pending payment stops being accepted (the configured timeout); null once completed. */
  expiresAt: Date | null;
}

export interface CallbackResult {
  httpStatus: number;
  message: string;
}

const GATEWAY: LendingActor = { id: 'GATEWAY', name: 'Payment gateway', type: 'EXTERNAL' };

/** The least a wallet repayment may be, unless the loan owes less. */
const MIN_REPAYMENT: Cents = 100;

/** A callback as kept: every field, its token and signature masked. */
function masked(body: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...body };
  for (const key of ['token', 'Signature', 'signature']) if (key in copy) copy[key] = '***';
  return copy;
}

function redact(body: Record<string, unknown>): string {
  return JSON.stringify(masked(body)).slice(0, 8000);
}

const textOf = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

/** Where a callback may carry our reference and the bank's (gebeya-new reads all four). */
const REFERENCE_FIELDS = ['txnRef', 'txn_ref', 'transactionId', 'transaction_id'] as const;

/**
 * Wallet repayments through the super-app gateway: the borrower starts a
 * payment (capped at today's payoff), the gateway calls back, and the callback
 * — authenticated, signature-verified, amount-checked — applies the repayment
 * exactly once. Money for a loan that can no longer take it is held as an
 * overpayment for refund, never dropped. A payment whose confirmation never
 * came, or came with another amount, is settled by staff from the bank's
 * reference, on the payment itself (maker–checker), so it cannot be booked twice.
 */
@Injectable()
export class WalletPayments {
  private readonly logger = new Logger('WalletPayments');

  constructor(
    @Inject(LOANS) private readonly loans: LoanRepository,
    @Inject(PAYMENT_INTENTS) private readonly intents: PaymentIntentRepository,
    @Inject(PROVIDERS) private readonly providers: ProviderRepository,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    @Inject(SUPER_APP) private readonly superApp: SuperApp,
    @Inject(BORROWER_NOTIFIER) private readonly notifier: BorrowerNotifier,
    @Inject(LENDING_LOCKS) private readonly locks: LendingLocks,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly book: LoanBook,
    private readonly ledger: LedgerPosting,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
    private readonly approvals: ApprovalUseCases,
  ) {}

  /** What a loan owes if settled today — accrued in memory, nothing written. */
  async payoffQuote(loanId: string): Promise<{ loan: LoanRecord; state: LoanState; payoff: Cents } | null> {
    const loan = await this.loans.find(loanId);
    if (!loan || loan.status !== 'ACTIVE') return null;
    const state = stateOf(loan);
    const projected = accrue(state, compileTerms(parseTerms(loan.terms)), Math.max(today(), state.accruedThrough)).state;
    return { loan, state: projected, payoff: totalOutstanding(projected) };
  }

  /**
   * Starts a wallet repayment for a borrower's own loan, capped at today's
   * payoff (the previous flow noticed an overpayment only after the wallet was
   * charged, and then dropped the money).
   */
  async start(input: {
    borrower: { id: string; phoneNumber: string };
    superAppToken: string;
    isTest: boolean;
    loanId: string;
    amount: Cents;
  }): Promise<StartRepaymentResult> {
    const windowMs = await this.windowMs();
    // Refused early without a lock; checked again under it (see reserve).
    const quote = await this.assertPayable(input, windowMs);

    const transactionId = globalThis.crypto.randomUUID();
    const transactionTime = this.gateway.timestamp();
    const actor: LendingActor = { id: input.borrower.phoneNumber, type: 'BORROWER' };

    if (input.isTest) {
      // A test session has no wallet: applied directly and labelled TEST, so it
      // is exercised end to end and never mistaken for real money.
      const receiptNo = await this.tx.run(async () => {
        await this.reserve(input, windowMs);
        const intent = await this.intents.create({
          transactionId,
          loanId: input.loanId,
          borrowerId: input.borrower.id,
          amount: input.amount,
          channel: 'TEST',
          status: 'COMPLETED',
          transactionTime,
          collectionAccountNo: null,
        });
        const posted = await this.book.repay({
          loanId: input.loanId,
          amount: input.amount,
          channel: 'TEST',
          paymentIntentId: intent.id,
          actor,
        });
        return posted.repayment.receiptNo;
      }, RETRY_DEADLOCKS);
      void this.notifyRepayment(input.loanId, input.amount, receiptNo);
      return { transactionId, status: 'COMPLETED', paymentToken: null, receiptNo, expiresAt: null };
    }

    // Repayments are collected into the lending provider's own account.
    const provider = await this.providers.findById(quote.loan.providerId);
    const { config, missing } = this.gateway.configFor(provider?.collectionAccountNo);
    if (!config) {
      this.logger.error({ missing }, 'Payment gateway not configured');
      throw new ApiError(503, 'Wallet repayments are not available right now.');
    }
    // The payment exists before the gateway is asked, and only one at a time:
    // the checks and the record in one short transaction under the loan's lock,
    // the gateway call after it (never while the lock is held).
    const intent = await this.tx.run(async () => {
      await this.reserve(input, windowMs);
      return this.intents.create({
        transactionId,
        loanId: input.loanId,
        borrowerId: input.borrower.id,
        amount: input.amount,
        channel: 'SUPERAPP',
        status: 'PENDING',
        transactionTime,
        collectionAccountNo: config.accountNo,
      });
    }, RETRY_DEADLOCKS);
    try {
      const { paymentToken } = await this.gateway.initiate({
        config,
        transactionId,
        transactionTime,
        amount: centsToDecimal(input.amount),
        superAppToken: input.superAppToken,
      });
      await this.audit.record({
        actorId: actor.id,
        actorType: 'BORROWER',
        action: 'REPAYMENT_INITIATED',
        entity: 'Loan',
        entityId: input.loanId,
        details: { transactionId, amount: centsToDecimal(input.amount), collectionAccountNo: config.accountNo },
      });
      return {
        transactionId,
        status: 'PENDING',
        paymentToken,
        receiptNo: null,
        expiresAt: new Date(intent.createdAt.getTime() + windowMs),
      };
    } catch (error) {
      await this.intents.markFailed(intent.id, error instanceof Error ? error.message : 'Initiation failed.');
      throw error;
    }
  }

  /**
   * Of these loans, those with a repayment staff recorded that a second person
   * has yet to approve: until then the borrower does not pay the same debt
   * from the wallet too.
   */
  async staffRepaymentsPending(loanIds: readonly string[]): Promise<Set<string>> {
    const pending = await this.approvals.pendingOf('Loan', [...loanIds], SERVICING_ACTIONS.manualRepayment);
    return new Set(pending.keys());
  }

  /**
   * Refuses a repayment staff record while the borrower's own wallet payment
   * of the loan waits for its PIN: both would pay the same debt.
   */
  async assertNoneWaiting(loanId: string): Promise<void> {
    const waiting = await this.pendingPayment(loanId);
    if (!waiting) return;
    throw new ApiError(
      409,
      `The borrower is paying ${formatMoney(waiting.amount, await this.settings.currency())} on this loan from the wallet right now. Wait a few minutes for it to finish, then look at what the loan owes.`,
    );
  }

  /**
   * The loan is the borrower's, its payout is not being reconciled, no
   * repayment staff recorded waits for approval, the amount is between 1.00
   * (or everything owed, when that is less) and today's payoff, and no payment
   * of it is open.
   */
  private async assertPayable(
    input: { borrower: { id: string }; loanId: string; amount: Cents },
    windowMs: number,
  ): Promise<{ loan: LoanRecord; state: LoanState; payoff: Cents }> {
    const quote = await this.payoffQuote(input.loanId);
    if (!quote || quote.loan.borrowerId !== input.borrower.id) throw new ApiError(404, 'Loan not found.');
    if (await this.loans.payoutUnconfirmed(input.loanId)) {
      // The money may never have arrived: nothing is taken until the bank says it did.
      throw new ApiError(
        409,
        'We are still checking with the bank that this loan’s money reached your account. You can repay once that is confirmed.',
      );
    }
    if ((await this.staffRepaymentsPending([input.loanId])).size) {
      throw new ApiError(
        409,
        'A payment you made at the bank is being recorded on this loan. You can repay once it has been checked.',
      );
    }
    // The last few cents of a loan can be paid too.
    const least = Math.min(MIN_REPAYMENT, quote.payoff);
    if (input.amount < least) throw new ApiError(400, `The minimum repayment is ${formatMoney(least)}.`, 'amount');
    if (input.amount > quote.payoff) {
      throw new ApiError(400, `The most you can pay today is ${formatMoney(quote.payoff)}.`, 'amount');
    }
    if (await this.intents.inFlight(input.loanId, new Date(Date.now() - windowMs))) {
      throw new ApiError(409, 'A payment for this loan is already waiting for confirmation. Please wait a moment.');
    }
    return quote;
  }

  /**
   * The same checks under the loan's lock, inside the transaction that records
   * the payment: two taps on Pay at the same moment start one payment, and the
   * other is told one is already waiting.
   */
  private async reserve(input: { borrower: { id: string }; loanId: string; amount: Cents }, windowMs: number): Promise<void> {
    await this.locks.acquire(lockNames.loan(input.loanId));
    await this.assertPayable(input, windowMs);
  }

  /**
   * A wallet payment for the loan still waiting for the customer's PIN, so
   * the app can keep waiting on it instead of starting a second one (which is
   * refused while this one is open).
   */
  async pendingPayment(loanId: string): Promise<{ transactionId: string; amount: Cents; expiresAt: Date } | null> {
    const windowMs = await this.windowMs();
    const intent = await this.intents.pendingFor(loanId, new Date(Date.now() - windowMs));
    if (!intent) return null;
    return {
      transactionId: intent.transactionId,
      amount: intent.amount,
      expiresAt: new Date(intent.createdAt.getTime() + windowMs),
    };
  }

  /**
   * The borrower's payment still in its window, whatever the loan: the app
   * picks the wait back up from here after the wallet's PIN prompt rebuilt its
   * page, instead of keeping the payment in the browser.
   */
  async pendingPaymentOf(
    borrowerId: string,
  ): Promise<{ transactionId: string; loanId: string; amount: Cents; startedAt: Date; expiresAt: Date } | null> {
    const windowMs = await this.windowMs();
    const intent = await this.intents.pendingForBorrower(borrowerId, new Date(Date.now() - windowMs));
    if (!intent) return null;
    return {
      transactionId: intent.transactionId,
      loanId: intent.loanId,
      amount: intent.amount,
      startedAt: intent.createdAt,
      expiresAt: new Date(intent.createdAt.getTime() + windowMs),
    };
  }

  /** How long a payment is in flight: the server's lock and the borrower's wait are the same. */
  private async windowMs(): Promise<number> {
    return ((await this.settings.pendingPaymentTimeoutMinutes()) || PAYMENT_WINDOW_MINUTES) * 60_000;
  }

  /** The SMS after a repayment: a receipt with the balance, or the paid-off message. */
  private async notifyRepayment(loanId: string, amount: Cents, receiptNo: string): Promise<void> {
    const [loan, currency, subject] = await Promise.all([
      this.loans.find(loanId),
      this.settings.currency(),
      this.directory.loan(loanId),
    ]);
    const phone = subject?.borrowerPhone;
    if (!loan || !phone) return;
    if (loan.status === 'PAID_OFF') {
      await this.notifier.notify({
        phone,
        template: 'LOAN_PAID_OFF',
        vars: { loanNumber: loan.loanNumber },
        entity: 'Loan',
        entityId: loanId,
      });
      return;
    }
    await this.notifier.notify({
      phone,
      template: 'REPAYMENT_RECEIVED',
      vars: {
        amount: formatMoney(amount, currency),
        loanNumber: loan.loanNumber,
        receiptNo,
        balance: formatMoney(owedOf(loan), currency),
      },
      entity: 'Loan',
      entityId: loanId,
    });
  }

  /** After a manual repayment (from the approval handler): the same receipt SMS. */
  notifyAfterRepayment(loanId: string, amount: Cents, receiptNo: string): void {
    void this.notifyRepayment(loanId, amount, receiptNo);
  }

  /**
   * Money that arrived for a loan that can no longer take it (repaid moments
   * earlier, or written off): booked as an overpayment the borrower can be
   * refunded.
   */
  private async holdAsCredit(loanId: string, amount: Cents, reference: string): Promise<void> {
    await this.locks.acquire(lockNames.loan(loanId));
    const loan = await this.loans.find(loanId);
    if (!loan) throw new ApiError(404, 'Loan not found.');
    const journal = await this.ledger.post({
      providerId: loan.providerId,
      loanId,
      businessDay: today(),
      type: 'REPAYMENT',
      description: `Unapplied payment ${reference} held for ${loan.loanNumber}`,
      idempotencyKey: `UNAPPLIED:${reference}`,
      createdById: GATEWAY.id,
      lines: [
        { account: 'CASH', debit: amount },
        { account: 'BORROWER_CREDITS', credit: amount, memo: 'Held for refund' },
      ],
    });
    await this.loans.adjustCredit(loanId, amount);
    this.audit.recordOnCommit({
      actorId: GATEWAY.id,
      actorType: 'EXTERNAL',
      action: 'PAYMENT_HELD_AS_CREDIT',
      entity: 'Loan',
      entityId: loanId,
      details: { reference, amount: centsToDecimal(amount), journalNo: journal.journalNo, loanStatus: loan.status },
    });
  }

  private rejected(action: string, details: Record<string, unknown>, ipAddress?: string | null, loanId?: string) {
    return this.audit.record({
      actorId: 'GATEWAY',
      actorType: 'EXTERNAL',
      action,
      entity: loanId ? 'Loan' : undefined,
      entityId: loanId,
      ipAddress,
      details,
    });
  }

  /** The payment a callback is about: ours may arrive in any of its reference fields. */
  private async intentFor(references: string[]): Promise<PaymentIntentRecord | null> {
    for (const reference of references) {
      const intent = await this.intents.byTransactionId(reference);
      if (intent) return intent;
    }
    return null;
  }

  /**
   * Whether a callback is the gateway's; null when it is, else the refusal.
   *
   * Its signature, keyed with the merchant key, is the one proof a borrower
   * cannot produce: a callback it verifies is applied whatever its
   * Authorization header says (missing, reshaped, or a token the super app no
   * longer accepts — all of which gebeya-new lets through). The bearer token
   * is an ordinary customer token, so it counts only when the signature is
   * not checked (PAYMENT_CALLBACK_STRICT=false, while the signature format is
   * confirmed on a live gateway); the super app then has to accept it, as
   * gebeya-new asks. Every refusal and every unverified callback applied is
   * recorded with what the callback carried (token and signature masked), so
   * the gateway's format can be read off a real one.
   */
  private async authenticate(
    intent: PaymentIntentRecord,
    body: Record<string, unknown>,
    authorization: string | null,
    meta: { ipAddress?: string | null },
  ): Promise<CallbackResult | null> {
    // Verified against the account this payment was signed for.
    const { config, missing } = this.gateway.configFor(intent.collectionAccountNo);
    const check = config
      ? this.gateway.verifyCallback(body, config, {
          transactionId: intent.transactionId,
          transactionTime: intent.transactionTime,
        })
      : null;
    if (check?.valid) return null;
    if (!config) this.logger.error({ missing }, 'Cannot verify a callback signature');

    const strict = this.gateway.strictCallbacks;
    const details = {
      txnRef: intent.transactionId,
      strict,
      signaturePresent: Boolean(body.Signature ?? body.signature),
      authorizationPresent: Boolean(authorization),
      payload: masked(body),
    };
    if (strict) {
      await this.rejected(
        'PAYMENT_CALLBACK_REJECTED',
        {
          ...details,
          reason: config ? 'signature does not verify' : `cannot verify the signature: ${missing.join(', ')} not set`,
        },
        meta.ipAddress,
        intent.loanId,
      );
      return config
        ? { httpStatus: 401, message: 'Invalid signature.' }
        : { httpStatus: 503, message: 'Payment verification is not available.' };
    }

    const bearer = unwrapSuperAppToken(authorization?.replace(/^Bearer\s+/i, ''));
    if (!bearer || !(await this.superApp.acceptsToken(`Bearer ${bearer}`))) {
      await this.rejected(
        'PAYMENT_CALLBACK_REJECTED',
        {
          ...details,
          reason: bearer
            ? 'signature does not verify, and the super app did not accept the token'
            : 'signature does not verify, and there is no token',
        },
        meta.ipAddress,
        intent.loanId,
      );
      return bearer
        ? { httpStatus: 401, message: 'Authentication failed.' }
        : { httpStatus: 401, message: 'Authorization header is missing.' };
    }
    await this.rejected('PAYMENT_CALLBACK_SIGNATURE_MISMATCH', details, meta.ipAddress, intent.loanId);
    return null;
  }

  /**
   * Applies a gateway callback. In order: a known transaction (found under any
   * field that carries our reference, as gebeya-new looks it up), proof it is
   * the gateway's (see `authenticate`), a matching amount — then the intent is
   * claimed in the transaction that posts the repayment, so a replayed or
   * concurrent callback applies it exactly once. A callback refused for one of
   * our payments is recorded in the audit trail with why and what it carried;
   * one that names no payment of ours, in the log.
   */
  async callback(
    body: Record<string, unknown>,
    authorization: string | null,
    meta: { ipAddress?: string | null },
  ): Promise<CallbackResult> {
    const references = [
      ...new Set(REFERENCE_FIELDS.map((field) => textOf(body[field]).trim()).filter(Boolean)),
    ];
    // Nothing ties these two to a payment, so they go to the log, not the audit
    // trail anyone on the internet could fill.
    if (!references.length) {
      this.logger.warn({ fields: Object.keys(body), ip: meta.ipAddress }, 'Payment callback without a reference');
      return { httpStatus: 400, message: 'txnRef is required.' };
    }

    const intent = await this.intentFor(references);
    if (!intent) {
      this.logger.warn(
        { references, fields: Object.keys(body), ip: meta.ipAddress },
        'Payment callback for a reference no payment has',
      );
    }
    // The same answer for unknown and already-applied: no probing of references.
    if (!intent || !['PENDING', 'EXPIRED'].includes(intent.status) || intent.channel !== 'SUPERAPP') {
      return { httpStatus: 200, message: 'Transaction reference not found or already processed.' };
    }
    const txnRef = intent.transactionId;

    const refused = await this.authenticate(intent, body, authorization, meta);
    if (refused) return refused;

    // The bank's own reference, when the callback carries one besides ours.
    const gatewayReference = references.find((reference) => reference !== txnRef) ?? null;

    const expected = intent.amount;
    const reported = textOf(body.paidAmount ?? body.paid_amount ?? body.amount).trim();
    if (reported) {
      let reportedCents: Cents | null;
      try {
        reportedCents = toCents(reported);
      } catch {
        reportedCents = null;
      }
      if (reportedCents !== expected) {
        // Not applied, and not lost: it waits in the settlement queue with what was reported.
        await this.intents.claim(intent.id, {
          status: 'FAILED',
          gatewayReference,
          failureCode: 'AMOUNT_MISMATCH',
          reportedAmount: reportedCents,
          failureReason: `Gateway reported ${reported}, expected ${centsToDecimal(expected)}.`,
          callbackPayload: redact(body),
        });
        await this.rejected(
          'PAYMENT_CALLBACK_AMOUNT_MISMATCH',
          { txnRef, reported, expected: centsToDecimal(expected) },
          meta.ipAddress,
          intent.loanId,
        );
        return { httpStatus: 200, message: 'Paid amount does not match; the payment was not applied.' };
      }
    }

    const status = textOf(body.status ?? body.Status).toUpperCase();
    if (status && /FAIL|CANCEL|REJECT|DECLIN/.test(status)) {
      await this.intents.claim(intent.id, {
        status: 'FAILED',
        gatewayReference,
        failureReason: `Gateway status ${status}`,
        failureCode: 'GATEWAY_FAILED',
        callbackPayload: redact(body),
      });
      return { httpStatus: 200, message: 'Failure recorded.' };
    }

    let receiptNo: string | null;
    try {
      receiptNo = await this.tx.run(async () => {
        const claimed = await this.intents.claim(intent.id, {
          status: 'COMPLETED',
          gatewayReference,
          callbackPayload: redact(body),
        });
        if (!claimed) return null;
        try {
          const posted = await this.book.repay({
            loanId: intent.loanId,
            amount: expected,
            channel: 'SUPERAPP',
            paymentIntentId: intent.id,
            externalReference: gatewayReference,
            actor: GATEWAY,
          });
          return posted.repayment.receiptNo;
        } catch (error) {
          // The bank's reference is on a receipt already: the same money, recorded by hand first.
          if (error instanceof ReferenceTakenError) {
            this.alreadyRecorded(intent, error);
            return null;
          }
          if (error instanceof ApiError && error.status === 409) {
            await this.holdAsCredit(intent.loanId, expected, intent.transactionId);
            return null;
          }
          throw error;
        }
      }, RETRY_DEADLOCKS);
    } catch (error) {
      // Rolled back: the intent is still claimable, so the gateway's retry applies it.
      this.logger.error({ err: error, txnRef }, 'Payment callback processing failed');
      return { httpStatus: 500, message: 'The payment could not be applied right now.' };
    }
    if (receiptNo) void this.notifyRepayment(intent.loanId, expected, receiptNo);
    return { httpStatus: 200, message: 'Payment confirmed.' };
  }

  private alreadyRecorded(intent: PaymentIntentRecord, error: ReferenceTakenError): void {
    this.audit.recordOnCommit({
      actorId: GATEWAY.id,
      actorType: 'EXTERNAL',
      action: 'PAYMENT_ALREADY_RECORDED',
      entity: 'Loan',
      entityId: intent.loanId,
      details: {
        transactionId: intent.transactionId,
        amount: centsToDecimal(intent.amount),
        reference: error.reference,
        receipt: error.receipt,
      },
    });
  }

  // ── Settlement by staff ───────────────────────────────────────────────────

  /** Wallet payments whose money is not on their loan. Those still in their window are left out. */
  async unbooked(
    filter: StaffScope & { status?: string; search?: string; loanId?: string },
    page: number,
    pageSize: number,
  ) {
    const waitingSince = new Date(Date.now() - (await this.windowMs()));
    return this.intents.unbooked({ ...filter, waitingSince }, page, pageSize);
  }

  payment(intentId: string): Promise<PaymentIntentRecord | null> {
    return this.intents.find(intentId);
  }

  /** A wallet payment staff may settle from the bank's reference, or why they may not. */
  async settleable(intentId: string): Promise<PaymentIntentRecord> {
    const intent = await this.intents.find(intentId);
    if (!intent || intent.channel !== 'SUPERAPP') throw new ApiError(404, 'Payment not found.');
    if (intent.status === 'COMPLETED') throw new ApiError(409, 'This payment is already on the loan.');
    if (intent.status === 'PENDING' && intent.createdAt.getTime() > Date.now() - (await this.windowMs())) {
      throw new ApiError(409, 'This payment is still waiting for its confirmation. Try again in a few minutes.');
    }
    return intent;
  }

  /**
   * Books a wallet payment from the bank's reference: the payment is claimed in
   * the transaction that posts it, so a confirmation that arrives afterwards
   * finds it done. The amount and the day are what the bank's statement shows.
   */
  async settle(
    intentId: string,
    input: { reference: string; amount: Cents; valueDay: Day; note: string | null },
    actor: LendingActor,
  ): Promise<{ receiptNo: string | null; loanId: string }> {
    const reference = normalizeReference(input.reference);
    const result = await this.tx.run(async () => {
      const intent = await this.settleable(intentId);
      const settled = await this.intents.settle(intent.id, {
        gatewayReference: reference,
        settledById: actor.id,
        note: input.note,
      });
      if (!settled) throw new ApiError(409, 'This payment has just been confirmed by the gateway.');
      this.audit.recordOnCommit({
        actorId: actor.id,
        actorName: actor.name,
        actorType: actor.type,
        action: 'PAYMENT_SETTLED_BY_REFERENCE',
        entity: 'Loan',
        entityId: intent.loanId,
        details: {
          transactionId: intent.transactionId,
          reference,
          requested: centsToDecimal(intent.amount),
          settled: centsToDecimal(input.amount),
          wasStatus: intent.status,
          failure: intent.failureCode,
        },
      });
      try {
        const posted = await this.book.repay({
          loanId: intent.loanId,
          amount: input.amount,
          channel: 'SUPERAPP',
          paymentIntentId: intent.id,
          externalReference: reference,
          note: input.note,
          valueDay: input.valueDay,
          actor,
        });
        return { receiptNo: posted.repayment.receiptNo, loanId: intent.loanId };
      } catch (error) {
        // Same money recorded already, or a date the loan cannot take: nothing changes.
        if (error instanceof ReferenceTakenError || (error instanceof ApiError && error.field === 'paidOn')) throw error;
        if (error instanceof ApiError && error.status === 409) {
          await this.holdAsCredit(intent.loanId, input.amount, intent.transactionId);
          return { receiptNo: null, loanId: intent.loanId };
        }
        throw error;
      }
    }, RETRY_DEADLOCKS);
    if (result.receiptNo) void this.notifyRepayment(result.loanId, input.amount, result.receiptNo);
    return result;
  }

  /**
   * Wallet payments nobody confirmed within the window stop blocking the loan.
   * They are not written off: a confirmation that arrives later is applied.
   */
  async expireStale(): Promise<number> {
    return this.intents.expireBefore(new Date(Date.now() - (await this.windowMs())));
  }
}
