import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalHandler,
} from '#core/application/ports/approval.port.js';
import { lendingCheckers } from '#modules/lending/domain/access/lending-permissions.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { formatMoney } from '#modules/lending/domain/money.js';
import { applyingActor } from '#modules/lending/kernel/application/actor.js';
import { oneOff, text } from '#modules/lending/kernel/application/approval-display.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { Disbursements } from './disbursements.service.js';

export const RESOLVE_DISBURSEMENT_ACTION = 'lending.disbursements.resolve';
export const REVERSE_PAYOUT_ACTION = 'lending.disbursements.reverse';
/** What a resolution request is about: the attempt (one request per attempt at a time). */
export const DISBURSEMENT_RESOURCE = 'DisbursementAttempt';

interface ResolvePayload {
  attemptId: string;
  resolution: 'CONFIRM' | 'FAIL';
  reference?: string | null;
  note: string;
  /** The loan was booked on the payout (UNCONFIRMED) when requested: reconciliation. */
  booked?: boolean;
}
interface ReversePayoutPayload {
  loanId: string;
  /** The bank's reference for the money it returned. */
  reference: string;
  reason: string;
}

/**
 * Resolving a disbursement whose outcome core banking left in doubt (or
 * reconciling one the loan was booked on without the bank's confirmation),
 * and reversing one the bank confirmed and later returned: one person checks
 * the transfer in core banking and makes the request, a second approves it.
 */
@Injectable()
export class OriginationApprovalHandlers implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
    private readonly disbursements: Disbursements,
    private readonly settings: LendingSettings,
    private readonly access: StaffAccess,
  ) {}

  onModuleInit(): void {
    const handler: ApprovalHandler<ResolvePayload> = {
      action: RESOLVE_DISBURSEMENT_ACTION,
      resourceType: DISBURSEMENT_RESOURCE,
      checkerPermissions: lendingCheckers('disbursements'),
      mandatory: true,
      scope: async (p) => {
        const attempt = await this.disbursements.find(p.attemptId);
        return this.access.requestScope(attempt ? await this.directory.loan(attempt.loanId) : null);
      },
      describe: async (p, maker) => {
        const { attempt, loan } = await this.disbursements.unresolved(maker, p.attemptId);
        if (p.resolution === 'CONFIRM' && !p.reference) {
          throw new ApiError(400, 'Enter the core banking reference that proves the transfer.', 'reference');
        }
        const booked = attempt.status === 'UNCONFIRMED';
        if (booked && p.resolution === 'FAIL') {
          // Said now, not only when a checker approves: something was repaid on the loan.
          const problem = await this.disbursements.notReceivedProblem(attempt.id);
          if (problem) throw new ApiError(409, problem);
        }
        return {
          resourceId: attempt.id,
          summary: booked
            ? `Reconcile the payout of ${loan.loanNumber}: ${p.resolution === 'CONFIRM' ? 'received' : 'not received'}`
            : `${p.resolution === 'CONFIRM' ? 'Confirm' : 'Fail'} disbursement of ${loan.loanNumber}`,
          before: null,
          after: { ...p },
        };
      },
      execute: async (p, maker, context) => {
        if (p.resolution === 'CONFIRM' && !p.reference) {
          throw new ApiError(400, 'Enter the core banking reference that proves the transfer.');
        }
        await this.disbursements.resolve(
          p.attemptId,
          p.resolution,
          { reference: p.reference, note: p.note },
          applyingActor(maker, context),
        );
        return p.attemptId;
      },
      present: async (p) => {
        const currency = await this.settings.currency();
        const attempt = await this.disbursements.find(p.attemptId);
        const loan = attempt ? await this.directory.loan(attempt.loanId) : null;
        const confirm = p.resolution === 'CONFIRM';
        // Booked without the bank's confirmation: the loan is already on the books.
        const booked = p.booked ?? attempt?.status === 'UNCONFIRMED';
        let impact: string[];
        if (booked) {
          impact = confirm
            ? ['The payout is recorded as received. The loan carries on as booked, with its schedule unchanged, and the borrower is told the money arrived.']
            : [
                'The loan is reversed: principal, fee, tax and every charge since come off the books in one journal, the money is back in the provider’s fund, and the borrower is told nothing is owed.',
                'Refused if anything has been repaid on the loan.',
              ];
        } else {
          impact = confirm
            ? ['The loan starts as disbursed: the borrower owes it and its schedule runs from today.']
            : ["Recorded as failed: the provider's reserved funds are released and the borrower owes nothing."];
        }
        return {
          sentence: booked
            ? `Approving will record that the payout of loan “${loan?.loanNumber ?? ''}” ${confirm ? 'reached' : 'did not reach'} the borrower.`
            : `Approving will mark the disbursement of loan “${loan?.loanNumber ?? ''}” as ${confirm ? 'received' : 'failed'}.`,
          impact,
          rows: [
            oneOff(
              'Decision',
              text(confirm ? 'The money reached the borrower' : 'The money did not reach the borrower'),
            ),
            // A reversal has no transfer to prove, so no reference.
            ...(confirm
              ? [oneOff('Core banking reference', text(p.reference ?? attempt?.cbsReference, { mono: true }))]
              : []),
            ...(attempt
              ? [
                  oneOff('Amount', text(formatMoney(attempt.amount, currency))),
                  oneOff('Paid to account', text(attempt.creditAccount, { mono: true })),
                ]
              : []),
          ],
          comparedWith: null,
          drifted: false,
          subject: loan
            ? { label: 'Loan', name: `${loan.loanNumber} · ${loan.borrowerName}`, href: consolePages.loan(loan.id) }
            : null,
          reason: p.note,
        };
      },
    };
    this.gate.register(handler as unknown as ApprovalHandler);

    const reverse: ApprovalHandler<ReversePayoutPayload> = {
      action: REVERSE_PAYOUT_ACTION,
      resourceType: 'Loan',
      checkerPermissions: lendingCheckers('disbursements'),
      mandatory: true,
      scope: async (p) => this.access.requestScope(await this.directory.loan(p.loanId)),
      describe: async (p, maker) => {
        const { loan } = await this.disbursements.reversible(maker, p.loanId);
        return {
          resourceId: loan.id,
          summary: `Reverse the payout of ${loan.loanNumber} (${p.reference})`,
          before: null,
          after: { ...p },
        };
      },
      execute: async (p, maker, context) =>
        (await this.disbursements.reversePayout(
          p.loanId,
          { reference: p.reference, reason: p.reason },
          applyingActor(maker, context),
        )) ?? p.loanId,
      present: async (p, request) => {
        const currency = await this.settings.currency();
        const loan = await this.directory.loan(p.loanId);
        const attempt = await this.disbursements.confirmedPayout(p.loanId);
        return {
          sentence: `Approving will reverse the payout of loan “${loan?.loanNumber ?? ''}”.`,
          impact: [
            'The loan leaves the books: principal, fee, tax and every charge since are reversed in one journal, the money is back in the provider’s fund, and the borrower owes nothing.',
            'Check in core banking that the bank has returned the money first. Refused if anything has been repaid on the loan.',
            ...(request.status === 'PENDING' && !attempt
              ? ['This payout is no longer confirmed, so approving will be refused.']
              : []),
          ],
          rows: [
            ...(attempt
              ? [
                  oneOff('Amount paid out', text(formatMoney(attempt.amount, currency))),
                  oneOff('Paid to account', text(attempt.creditAccount, { mono: true })),
                  oneOff('Reference of the payout', text(attempt.cbsReference, { mono: true })),
                ]
              : []),
            oneOff('Reference of the return', text(p.reference, { mono: true })),
          ],
          comparedWith: null,
          drifted: false,
          subject: loan
            ? { label: 'Loan', name: `${loan.loanNumber} · ${loan.borrowerName}`, href: consolePages.loan(p.loanId) }
            : null,
          reason: p.reason,
        };
      },
    };
    this.gate.register(reverse as unknown as ApprovalHandler);
  }
}
