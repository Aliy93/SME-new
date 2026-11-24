import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import { today } from '#modules/lending/domain/business-date.js';
import { accrue, totalOutstanding, type LoanState } from '#modules/lending/domain/engine.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import { centsToDecimal, formatMoney, toCents, type Cents } from '#modules/lending/domain/money.js';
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
  type PaymentIntentRepository,
} from './ports/payment-intent.repository.js';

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

function redact(body: Record<string, unknown>): string {
  const copy: Record<string, unknown> = { ...body };
  for (const key of ['token', 'Signature', 'signature']) if (key in copy) copy[key] = '***';
  return JSON.stringify(copy).slice(0, 8000);
}

const textOf = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

/**
 * Wallet repayments through the super-app gateway: the borrower starts a
 * payment (capped at today's payoff), the gateway calls back, and the callback
 * — authenticated, signature-verified, amount-checked — applies the repayment
 * exactly once. Money for a loan that can no longer take it is held as an
 * overpayment for refund, never dropped.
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
    const quote = await this.payoffQuote(input.loanId);
    if (!quote || quote.loan.borrowerId !== input.borrower.id) throw new ApiError(404, 'Loan not found.');
    if (input.amount < 100) throw new ApiError(400, 'The minimum repayment is 1.00.', 'amount');
    if (input.amount > quote.payoff) {
      throw new ApiError(400, `The most you can pay today is ${formatMoney(quote.payoff)}.`, 'amount');
    }
    const timeoutMinutes = (await this.settings.pendingPaymentTimeoutMinutes()) || 30;
    if (await this.intents.inFlight(input.loanId, new Date(Date.now() - timeoutMinutes * 60_000))) {
      throw new ApiError(409, 'A payment for this loan is already waiting for confirmation. Please wait a moment.');
    }

    const transactionId = globalThis.crypto.randomUUID();
    const transactionTime = this.gateway.timestamp();
    const actor: LendingActor = { id: input.borrower.phoneNumber, type: 'BORROWER' };

    if (input.isTest) {
      // A test session has no wallet: applied directly and labelled TEST, so it
      // is exercised end to end and never mistaken for real money.
      const receiptNo = await this.tx.run(async () => {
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
      });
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
    const intent = await this.intents.create({
      transactionId,
      loanId: input.loanId,
      borrowerId: input.borrower.id,
      amount: input.amount,
      channel: 'SUPERAPP',
      status: 'PENDING',
      transactionTime,
      collectionAccountNo: config.accountNo,
    });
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
        expiresAt: new Date(intent.createdAt.getTime() + timeoutMinutes * 60_000),
      };
    } catch (error) {
      await this.intents.markFailed(intent.id, error instanceof Error ? error.message : 'Initiation failed.');
      throw error;
    }
  }

  /**
   * A wallet payment for the loan still waiting for the customer's PIN, so
   * the app can keep waiting on it instead of starting a second one (which is
   * refused while this one is open).
   */
  async pendingPayment(loanId: string): Promise<{ transactionId: string; amount: Cents; expiresAt: Date } | null> {
    const timeoutMinutes = (await this.settings.pendingPaymentTimeoutMinutes()) || 30;
    const intent = await this.intents.pendingFor(loanId, new Date(Date.now() - timeoutMinutes * 60_000));
    if (!intent) return null;
    return {
      transactionId: intent.transactionId,
      amount: intent.amount,
      expiresAt: new Date(intent.createdAt.getTime() + timeoutMinutes * 60_000),
    };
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

  /**
   * Applies a gateway callback. In order: a valid bearer token, a known
   * transaction, a verified signature, a matching amount — then the intent is
   * claimed in the transaction that posts the repayment, so a replayed or
   * concurrent callback applies it exactly once.
   */
  async callback(
    body: Record<string, unknown>,
    authorization: string | null,
    meta: { ipAddress?: string | null },
  ): Promise<CallbackResult> {
    const bearer = unwrapSuperAppToken(authorization?.replace(/^Bearer\s+/i, ''));
    if (!bearer) return { httpStatus: 401, message: 'Authorization header is missing.' };
    try {
      await this.superApp.validateToken(`Bearer ${bearer}`);
    } catch (error) {
      await this.rejected(
        'PAYMENT_CALLBACK_REJECTED',
        { reason: 'token validation failed', detail: error instanceof Error ? error.message : 'unknown' },
        meta.ipAddress,
      );
      return { httpStatus: 401, message: 'Authentication failed.' };
    }

    const txnRef = textOf(body.txnRef) || textOf(body.transactionId);
    if (!txnRef) return { httpStatus: 400, message: 'txnRef is required.' };

    const intent = await this.intents.byTransactionId(txnRef);
    // The same answer for unknown and already-applied: no probing of references.
    if (!intent || !['PENDING', 'EXPIRED'].includes(intent.status) || intent.channel !== 'SUPERAPP') {
      return { httpStatus: 200, message: 'Transaction reference not found or already processed.' };
    }

    // Verified against the account this payment was signed for.
    const { config, missing } = this.gateway.configFor(intent.collectionAccountNo);
    const strict = this.gateway.strictCallbacks;
    if (!config) {
      this.logger.error({ missing }, 'Cannot verify a callback signature');
      if (strict) return { httpStatus: 503, message: 'Payment verification is not available.' };
    } else {
      const check = this.gateway.verifyCallback(body, config, {
        transactionId: intent.transactionId,
        transactionTime: intent.transactionTime,
      });
      if (!check.valid) {
        await this.rejected(
          strict ? 'PAYMENT_CALLBACK_REJECTED' : 'PAYMENT_CALLBACK_SIGNATURE_MISMATCH',
          { txnRef, strict, signaturePresent: Boolean(body.Signature ?? body.signature) },
          meta.ipAddress,
          intent.loanId,
        );
        if (strict) return { httpStatus: 401, message: 'Invalid signature.' };
      }
    }

    // The bank's own reference, when the callback carries one besides ours.
    const bankId = textOf(body.transactionId);
    const gatewayReference = bankId && bankId !== txnRef ? bankId : null;

    const expected = intent.amount;
    const reported = textOf(body.paidAmount ?? body.amount).trim();
    if (reported) {
      let reportedCents: Cents | null;
      try {
        reportedCents = toCents(reported);
      } catch {
        reportedCents = null;
      }
      if (reportedCents !== expected) {
        await this.intents.claim(intent.id, {
          status: 'FAILED',
          gatewayReference,
          failureReason: `Gateway reported ${reported}, expected ${centsToDecimal(expected)}.`,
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
          if (error instanceof ApiError && error.status === 409) {
            await this.holdAsCredit(intent.loanId, expected, intent.transactionId);
            return null;
          }
          throw error;
        }
      });
    } catch (error) {
      // Rolled back: the intent is still claimable, so the gateway's retry applies it.
      this.logger.error({ err: error, txnRef }, 'Payment callback processing failed');
      return { httpStatus: 500, message: 'The payment could not be applied right now.' };
    }
    if (receiptNo) void this.notifyRepayment(intent.loanId, expected, receiptNo);
    return { httpStatus: 200, message: 'Payment confirmed.' };
  }

  /** Wallet payments nobody confirmed within the timeout. A late callback is still honoured. */
  async expireStale(): Promise<number> {
    const timeoutMinutes = (await this.settings.pendingPaymentTimeoutMinutes()) || 30;
    return this.intents.expireBefore(new Date(Date.now() - timeoutMinutes * 60_000));
  }
}
