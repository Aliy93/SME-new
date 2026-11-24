import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalHandler,
  type ApprovalPresentation,
} from '#core/application/ports/approval.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { lendingCheckers } from '#modules/lending/domain/access/lending-permissions.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { formatMoney, parseUserAmount } from '#modules/lending/domain/money.js';
import { applyingActor } from '#modules/lending/kernel/application/actor.js';
import { displayContext, oneOff, text } from '#modules/lending/kernel/application/approval-display.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import { assertProviderAccess } from '#modules/lending/kernel/application/staff-scope.js';
import { formatDateTime } from '#modules/lending/domain/format.js';
import { owedOf, type LoanRecord } from '../domain/loan.js';
import { LoanBook } from './loan-book.service.js';
import { WalletPayments } from './wallet-payments.service.js';

export const SERVICING_ACTIONS = {
  manualRepayment: 'lending.repayments.manual',
  reverseRepayment: 'lending.repayments.reverse',
  writeOff: 'lending.loans.write-off',
  refund: 'lending.loans.refund',
} as const;

interface ManualRepaymentPayload {
  loanId: string;
  amount: string;
  reference: string;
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
 * Maker–checker for money movements on loans: a manual repayment, reversing a
 * repayment, writing a loan off, refunding an overpayment. None is applied by
 * the person requesting it; each is confined to the loan's provider.
 */
@Injectable()
export class ServicingApprovalHandlers implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    private readonly book: LoanBook,
    private readonly payments: WalletPayments,
    private readonly settings: LendingSettings,
  ) {}

  private async loanFor(maker: Principal, loanId: string): Promise<LoanRecord> {
    const loan = await this.book.find(loanId);
    assertProviderAccess(maker, loan.providerId, 'Loan');
    return loan;
  }

  private subject(loan: LoanRecord | null) {
    return loan ? { label: 'Loan', name: loan.loanNumber, href: `/lending/loans/${loan.id}` } : null;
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
    const loanScope = async (loanId: string) => ({ providerId: (await this.book.find(loanId)).providerId });

    this.register<ManualRepaymentPayload>({
      action: SERVICING_ACTIONS.manualRepayment,
      resourceType: 'Loan',
      checkerPermissions: lendingCheckers('repayments'),
      mandatory: true,
      scope: (p) => loanScope(p.loanId),
      describe: async (p, maker) => {
        const loan = await this.loanFor(maker, p.loanId);
        if (loan.status !== 'ACTIVE') throw new ApiError(409, 'Only an active loan can take a repayment.');
        amountOf(p.amount);
        return {
          resourceId: loan.id,
          summary: `Manual repayment of ${p.amount} on ${loan.loanNumber} (${p.reference})`,
          before: null,
          after: { ...p },
        };
      },
      execute: async (p, maker, context) => {
        const amount = amountOf(p.amount);
        const posted = await this.book.repay({
          loanId: p.loanId,
          amount,
          channel: 'MANUAL',
          externalReference: p.reference,
          actor: applyingActor(maker, context),
        });
        this.payments.notifyAfterRepayment(p.loanId, amount, posted.repayment.receiptNo);
        return posted.repayment.receiptNo;
      },
      present: async (p) => {
        const ctx = displayContext(await this.settings.currency());
        const loan = await this.book.find(p.loanId).catch(() => null);
        return this.presentation(loan, `record a repayment on loan “${loan?.loanNumber ?? ''}”`, {
          rows: [
            oneOff('Amount received', text(ctx.money(p.amount))),
            oneOff('Reference', text(p.reference, { mono: true })),
            oneOff('Note', text(p.note)),
          ],
          impact: [
            ...this.loanFacts(loan, ctx.currency),
            'Applied as if the borrower paid it: penalties first, then fees, interest, tax and principal. Posts a journal and issues a receipt.',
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
