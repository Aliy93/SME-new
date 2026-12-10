import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalHandler,
  type ApprovalPresentation,
} from '#core/application/ports/approval.port.js';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { lendingCheckers } from '#modules/lending/domain/access/lending-permissions.js';
import { dayToIso, formatDay, isoToDay, today, type Day } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { formatMoney, parseUserAmount, type Cents } from '#modules/lending/domain/money.js';
import {
  BANK_REFERENCE_HINT,
  isBankReference,
  PAYMENT_SOURCE_LABELS,
  referenceProblem,
  type PaymentSource,
} from '#modules/lending/domain/payment-reference.js';
import { applyingActor } from '#modules/lending/kernel/application/actor.js';
import { displayContext, oneOff, text } from '#modules/lending/kernel/application/approval-display.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { formatDateTime } from '#modules/lending/domain/format.js';
import { owedOf, type LoanRecord } from '../domain/loan.js';
import { LoanBook } from './loan-book.service.js';
import { RepaymentEvidence } from './repayment-evidence.service.js';
import { SERVICING_ACTIONS } from './servicing-actions.js';
import { WalletPayments } from './wallet-payments.service.js';

interface ManualRepaymentPayload {
  loanId: string;
  amount: string;
  reference: string;
  /** Requests made before these were recorded have none. */
  source?: PaymentSource;
  /** YYYY-MM-DD */
  paidOn?: string;
  evidenceId?: string | null;
  note?: string | null;
}
interface SettlePaymentPayload {
  paymentId: string;
  amount: string;
  reference: string;
  paidOn: string;
  note?: string | null;
}
interface ReversePayload {
  repaymentId: string;
  reason: string;
}
interface WriteOffPayload {
  loanId: string;
  reason: string;
}
interface RefundPayload {
  loanId: string;
  amount: string;
  reference: string;
}

function amountOf(value: string) {
  const amount = parseUserAmount(value);
  if (amount === null) throw new ApiError(400, 'Enter a positive amount with at most two decimals.', 'amount');
  return amount;
}

/**
 * Maker–checker for money movements on loans: a manual repayment, settling a
 * wallet payment that was never confirmed, reversing a repayment, writing a
 * loan off, refunding an overpayment. None is applied by the person requesting
 * it; each is confined to the loan's provider and its borrower's branch.
 */
@Injectable()
export class ServicingApprovalHandlers implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly book: LoanBook,
    private readonly payments: WalletPayments,
    private readonly evidence: RepaymentEvidence,
    private readonly settings: LendingSettings,
    private readonly access: StaffAccess,
  ) {}

  /** The day a payment was made: today, or as far back as the settings allow and the loan can take. */
  private async assertPaidOn(loan: LoanRecord, paidOn: string | undefined): Promise<Day> {
    const now = today();
    if (!paidOn) return now;
    const day = isoToDay(paidOn);
    if (day > now) throw new ApiError(400, 'A payment cannot be dated in the future.', 'paidOn');
    const furthest = now - (await this.settings.maxBackdateDays());
    if (day < furthest) {
      // Name the day that is actually accepted: the loan's own history (its
      // last payment) may allow even less than the settings do.
      const earliest = await this.book.earliestPaymentDay(loan.id);
      throw new ApiError(
        400,
        `A payment can be dated ${dayToIso(Math.max(furthest, earliest))} at the earliest.`,
        'paidOn',
      );
    }
    if (day < now) await this.book.owedOn(loan.id, day);
    return day;
  }

  private async assertWithinLimit(amount: Cents): Promise<void> {
    const limit = (await this.settings.manualRepaymentLimit()) * 100;
    if (limit > 0 && amount > limit) {
      throw new ApiError(
        400,
        `One request may record at most ${formatMoney(limit, await this.settings.currency())}.`,
        'amount',
      );
    }
  }

  /**
   * A repayment staff record pays what the loan owes and no more: the rest
   * would only be held for a refund, and is nearly always a mistyped amount.
   */
  private async assertNotAboveOwed(loan: LoanRecord, amount: Cents, day: Day): Promise<void> {
    const { owed } = await this.book.owedOn(loan.id, day);
    if (amount <= owed) return;
    const figure = formatMoney(owed, await this.settings.currency());
    throw new ApiError(
      400,
      day < today()
        ? `This loan owed ${figure} on ${formatDay(day)}. A repayment cannot be more than that.`
        : `This loan owes ${figure} today. A repayment cannot be more than that.`,
      'amount',
    );
  }

  /** For the checker of a waiting repayment: it is now more than the loan owes, so it would be refused. */
  private async aboveOwedFact(
    loan: LoanRecord | null,
    amount: Cents | null,
    paidOn: string | undefined,
    currency: string,
  ): Promise<string[]> {
    if (loan?.status !== 'ACTIVE' || amount === null) return [];
    const position = await this.book.owedOn(loan.id, paidOn ? isoToDay(paidOn) : today()).catch(() => null);
    if (!position || amount <= position.owed) return [];
    return [
      `The loan owes only ${formatMoney(position.owed, currency)} for that day, less than this repayment, so approving will be refused. Reject it and record the right amount.`,
    ];
  }

  /** What the checker should know about the day the money was paid. */
  private async datingFacts(
    loan: LoanRecord | null,
    amount: Cents | null,
    paidOn: string | undefined,
    currency: string,
  ): Promise<string[]> {
    if (!loan || amount === null || !paidOn || isoToDay(paidOn) >= today()) return [];
    const giveBack = await this.book.previewGiveBack(loan.id, amount, isoToDay(paidOn));
    if (!giveBack) return ['Posted as of the payment date, when the loan’s history allows it.'];
    const total = giveBack.interest + giveBack.penalty + giveBack.tax;
    return total > 0
      ? [`Posted as of ${formatDay(isoToDay(paidOn))}: ${formatMoney(total, currency)} charged since then is given back.`]
      : [`Posted as of ${formatDay(isoToDay(paidOn))}.`];
  }

  private async loanFor(maker: Principal, loanId: string): Promise<LoanRecord> {
    const loan = await this.book.find(loanId);
    await this.access.assertRecord(maker, loan, 'Loan');
    return loan;
  }

  private subject(loan: LoanRecord | null) {
    return loan ? { label: 'Loan', name: loan.loanNumber, href: consolePages.loan(loan.id) } : null;
  }

  private loanFacts(loan: LoanRecord | null, currency: string): string[] {
    return loan
      ? [
          `The loan is ${loan.status.toLowerCase().replace(/_/g, ' ')} and owes ${formatMoney(owedOf(loan), currency)} as of its last accrual.`,
        ]
      : [];
  }

  private register<T>(handler: ApprovalHandler<T>): void {
    this.gate.register(handler as unknown as ApprovalHandler);
  }

  onModuleInit(): void {
    const loanScope = async (loanId: string) => this.access.requestScope(await this.book.find(loanId));

    this.register<ManualRepaymentPayload>({
      action: SERVICING_ACTIONS.manualRepayment,
      resourceType: 'Loan',
      checkerPermissions: lendingCheckers('repayments'),
      mandatory: true,
      scope: (p) => loanScope(p.loanId),
      describe: async (p, maker) => {
        const loan = await this.loanFor(maker, p.loanId);
        if (loan.status !== 'ACTIVE') throw new ApiError(409, 'Only an active loan can take a repayment.');
        await this.book.assertPayoutSettled(loan.id);
        await this.payments.assertNoneWaiting(loan.id);
        const amount = amountOf(p.amount);
        await this.assertWithinLimit(amount);
        const problem = referenceProblem(p.source ?? 'OTHER', p.reference);
        if (problem) throw new ApiError(400, problem, 'reference');
        await this.book.assertReferenceFree(loan.providerId, p.reference);
        await this.assertNotAboveOwed(loan, amount, await this.assertPaidOn(loan, p.paidOn));
        if (p.evidenceId) await this.evidence.unused(p.evidenceId, loan.id);
        else if (await this.settings.receiptRequired()) {
          throw new ApiError(400, 'Attach the receipt or bank slip.', 'evidenceId');
        }
        return {
          resourceId: loan.id,
          summary: `Manual repayment of ${p.amount} on ${loan.loanNumber} (${p.reference})`,
          before: null,
          after: { ...p },
        };
      },
      execute: async (p, maker, context) => {
        const amount = amountOf(p.amount);
        await this.book.assertPayoutSettled(p.loanId);
        const receiptNo = await this.tx.run(async () => {
          const posted = await this.book.repay({
            loanId: p.loanId,
            amount,
            channel: 'MANUAL',
            externalReference: p.reference,
            paymentSource: p.source ?? null,
            note: p.note ?? null,
            valueDay: p.paidOn ? isoToDay(p.paidOn) : undefined,
            // Again as of now: the loan may owe less than when it was requested.
            refuseExcess: true,
            actor: applyingActor(maker, context),
          });
          if (p.evidenceId) await this.evidence.link(p.evidenceId, posted.repayment.id);
          return posted.repayment.receiptNo;
        }, RETRY_DEADLOCKS);
        this.payments.notifyAfterRepayment(p.loanId, amount, receiptNo);
        return receiptNo;
      },
      present: async (p, request) => {
        const ctx = displayContext(await this.settings.currency());
        const loan = await this.book.find(p.loanId).catch(() => null);
        const receipt = p.evidenceId ? await this.evidence.find(p.evidenceId) : null;
        const amount = parseUserAmount(p.amount);
        const waiting = loan ? await this.payments.unbooked({ providerId: null, branches: null, loanId: loan.id }, 1, 5) : null;
        return this.presentation(loan, `record a repayment on loan “${loan?.loanNumber ?? ''}”`, {
          rows: [
            oneOff('Amount received', text(ctx.money(p.amount))),
            ...(p.source ? [oneOff('How it was paid', text(PAYMENT_SOURCE_LABELS[p.source]))] : []),
            ...(p.paidOn ? [oneOff('Paid on', text(formatDay(isoToDay(p.paidOn))))] : []),
            oneOff('Reference', text(p.reference, { mono: true })),
            oneOff(
              'Receipt',
              receipt
                ? { type: 'file', text: receipt.fileName, href: `/api/lending/repayment-evidence/${receipt.id}` }
                : text(null, { empty: 'Not attached' }),
            ),
            oneOff('Note', text(p.note)),
          ],
          impact: [
            ...this.loanFacts(loan, ctx.currency),
            ...(request.status === 'PENDING' ? await this.aboveOwedFact(loan, amount, p.paidOn, ctx.currency) : []),
            ...(waiting?.total
              ? [
                  `This loan has a wallet payment that was never booked (${waiting.rows
                    .map((r) => formatMoney(r.amount, ctx.currency))
                    .join(', ')}). If this is the same money, reject this request and settle that payment instead.`,
                ]
              : []),
            ...(await this.datingFacts(loan, amount, p.paidOn, ctx.currency)),
            'Applied as if the borrower paid it: penalties first, then fees, interest, tax and principal. Posts a journal and issues a receipt.',
          ],
        });
      },
    });

    this.register<SettlePaymentPayload>({
      action: SERVICING_ACTIONS.settlePayment,
      resourceType: 'PaymentIntent',
      checkerPermissions: lendingCheckers('repayments'),
      mandatory: true,
      scope: async (p) => loanScope((await this.payments.settleable(p.paymentId)).loanId),
      describe: async (p, maker) => {
        const payment = await this.payments.settleable(p.paymentId);
        const loan = await this.loanFor(maker, payment.loanId);
        amountOf(p.amount);
        if (!isBankReference(p.reference)) throw new ApiError(400, BANK_REFERENCE_HINT, 'reference');
        await this.book.assertReferenceFree(loan.providerId, p.reference);
        if (loan.status === 'ACTIVE') await this.assertPaidOn(loan, p.paidOn);
        return {
          resourceId: payment.id,
          summary: `Settle a wallet payment of ${p.amount} on ${loan.loanNumber} (${p.reference})`,
          before: null,
          after: { ...p },
        };
      },
      execute: async (p, maker, context) => {
        const settled = await this.payments.settle(
          p.paymentId,
          {
            reference: p.reference,
            amount: amountOf(p.amount),
            valueDay: isoToDay(p.paidOn),
            note: p.note ?? null,
          },
          applyingActor(maker, context),
        );
        return settled.receiptNo ?? 'HELD';
      },
      present: async (p) => {
        const ctx = displayContext(await this.settings.currency());
        const payment = await this.payments.payment(p.paymentId);
        const loan = payment ? await this.book.find(payment.loanId).catch(() => null) : null;
        const amount = parseUserAmount(p.amount);
        return this.presentation(loan, `book a wallet payment on loan “${loan?.loanNumber ?? ''}”`, {
          rows: [
            oneOff('Amount to book', text(ctx.money(p.amount))),
            ...(payment
              ? [
                  oneOff('Asked for', text(formatMoney(payment.amount, ctx.currency))),
                  ...(payment.reportedAmount === null
                    ? []
                    : [oneOff('Reported by the gateway', text(formatMoney(payment.reportedAmount, ctx.currency)))]),
                  oneOff('Started', text(formatDateTime(payment.createdAt))),
                  oneOff('Why it was not booked', text(payment.failureReason, { empty: 'No confirmation came' })),
                ]
              : []),
            oneOff('Bank reference', text(p.reference, { mono: true })),
            oneOff('Paid on', text(formatDay(isoToDay(p.paidOn)))),
            oneOff('Note', text(p.note)),
          ],
          impact: [
            ...this.loanFacts(loan, ctx.currency),
            ...(await this.datingFacts(loan, amount, p.paidOn, ctx.currency)),
            loan && loan.status !== 'ACTIVE'
              ? 'The loan cannot take a payment any more: the money is held on it as the borrower’s, to be refunded.'
              : 'Books the payment once: a confirmation that arrives later changes nothing.',
            'Check the amount, the reference and the day against the bank statement first.',
          ],
        });
      },
    });

    this.register<ReversePayload>({
      action: SERVICING_ACTIONS.reverseRepayment,
      resourceType: 'Repayment',
      checkerPermissions: lendingCheckers('repayments'),
      mandatory: true,
      scope: async (p) => loanScope((await this.book.findRepayment(p.repaymentId)).loanId),
      describe: async (p, maker) => {
        const repayment = await this.book.findRepayment(p.repaymentId);
        const loan = await this.loanFor(maker, repayment.loanId);
        if (repayment.status !== 'POSTED') throw new ApiError(409, 'This repayment has already been reversed.');
        return {
          resourceId: repayment.id,
          summary: `Reverse ${repayment.receiptNo} (${formatMoney(repayment.amount)}) on ${loan.loanNumber}`,
          before: null,
          after: { ...p },
        };
      },
      execute: async (p, maker, context) => {
        const { journal } = await this.book.reverseRepayment(p.repaymentId, p.reason, applyingActor(maker, context));
        return journal.journalNo;
      },
      present: async (p) => {
        const ctx = displayContext(await this.settings.currency());
        const repayment = await this.book.findRepayment(p.repaymentId).catch(() => null);
        const loan = repayment ? await this.book.find(repayment.loanId).catch(() => null) : null;
        return this.presentation(loan, `reverse receipt “${repayment?.receiptNo ?? ''}”`, {
          rows: repayment
            ? [
                oneOff('Receipt', text(repayment.receiptNo, { mono: true })),
                oneOff('Amount', text(formatMoney(repayment.amount, ctx.currency))),
                oneOff('Received', text(formatDateTime(repayment.receivedAt))),
                oneOff('Channel', text(repayment.channel)),
              ]
            : [],
          impact: [
            'Undoes the repayment: the loan owes that money again, and a reversing journal is posted. A loan it had paid off is reopened.',
          ],
          reason: p.reason,
        });
      },
    });

    this.register<WriteOffPayload>({
      action: SERVICING_ACTIONS.writeOff,
      resourceType: 'Loan',
      checkerPermissions: lendingCheckers('loans'),
      mandatory: true,
      scope: (p) => loanScope(p.loanId),
      describe: async (p, maker) => {
        const loan = await this.loanFor(maker, p.loanId);
        if (loan.status !== 'ACTIVE') throw new ApiError(409, 'Only an active loan can be written off.');
        return { resourceId: loan.id, summary: `Write off ${loan.loanNumber}`, before: null, after: { ...p } };
      },
      execute: async (p, maker, context) => {
        const { journal } = await this.book.writeOff(p.loanId, p.reason, applyingActor(maker, context));
        return journal.journalNo;
      },
      present: async (p, request) => {
        const ctx = displayContext(await this.settings.currency());
        const loan = await this.book.find(p.loanId).catch(() => null);
        const pending = request.status === 'PENDING';
        return this.presentation(loan, `write off loan “${loan?.loanNumber ?? ''}”`, {
          rows: loan ? [oneOff('Outstanding written off', text(formatMoney(owedOf(loan), ctx.currency)))] : [],
          impact: [
            ...this.loanFacts(loan, ctx.currency),
            ...(pending && loan && loan.status !== 'ACTIVE'
              ? ['This loan is no longer active, so approving will be refused.']
              : []),
            'Interest is brought up to date, then everything outstanding is removed from the books and the loan is closed. Only an active loan can be written off.',
          ],
          reason: p.reason,
        });
      },
    });

    this.register<RefundPayload>({
      action: SERVICING_ACTIONS.refund,
      resourceType: 'Loan',
      checkerPermissions: lendingCheckers('loans'),
      mandatory: true,
      scope: (p) => loanScope(p.loanId),
      describe: async (p, maker) => {
        const loan = await this.loanFor(maker, p.loanId);
        const amount = amountOf(p.amount);
        if (amount > loan.creditBalance) {
          throw new ApiError(409, 'The refund is more than the overpayment held for this loan.');
        }
        return {
          resourceId: loan.id,
          summary: `Refund overpayment of ${p.amount} on ${loan.loanNumber}`,
          before: null,
          after: { ...p },
        };
      },
      execute: async (p, maker, context) => {
        const journal = await this.book.refund(p.loanId, amountOf(p.amount), p.reference, applyingActor(maker, context));
        return journal.journalNo;
      },
      present: async (p) => {
        const ctx = displayContext(await this.settings.currency());
        const loan = await this.book.find(p.loanId).catch(() => null);
        return this.presentation(loan, `refund an overpayment on loan “${loan?.loanNumber ?? ''}”`, {
          rows: [oneOff('Refund', text(ctx.money(p.amount))), oneOff('Reference', text(p.reference, { mono: true }))],
          impact: [
            ...(loan ? [`Overpayment held on this loan: ${formatMoney(loan.creditBalance, ctx.currency)}.`] : []),
            "Pays the overpayment back out of the provider's cash. Refused if it is more than the overpayment held.",
          ],
        });
      },
    });
  }

  private presentation(
    loan: LoanRecord | null,
    phrase: string,
    parts: Pick<ApprovalPresentation, 'rows' | 'impact'> & { reason?: string },
  ): ApprovalPresentation {
    return {
      sentence: `Approving will ${phrase}.`,
      impact: parts.impact,
      rows: parts.rows,
      comparedWith: null,
      drifted: false,
      subject: this.subject(loan),
      reason: parts.reason ?? null,
    };
  }
}
