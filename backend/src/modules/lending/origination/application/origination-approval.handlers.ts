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
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import { Disbursements } from './disbursements.service.js';

export const RESOLVE_DISBURSEMENT_ACTION = 'lending.disbursements.resolve';

interface ResolvePayload {
  attemptId: string;
  resolution: 'CONFIRM' | 'FAIL';
  reference?: string | null;
  note: string;
}

/**
 * Resolving a disbursement whose outcome core banking left in doubt: one
 * person checks the transfer in core banking and requests the outcome, a
 * second approves it.
 */
@Injectable()
export class OriginationApprovalHandlers implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
    private readonly disbursements: Disbursements,
    private readonly settings: LendingSettings,
  ) {}

  onModuleInit(): void {
    const handler: ApprovalHandler<ResolvePayload> = {
      action: RESOLVE_DISBURSEMENT_ACTION,
      resourceType: 'DisbursementAttempt',
      checkerPermissions: lendingCheckers('disbursements'),
      mandatory: true,
      scope: async (p) => {
        const attempt = await this.disbursements.find(p.attemptId);
        const loan = attempt ? await this.directory.loan(attempt.loanId) : null;
        return { providerId: loan?.providerId ?? null };
      },
      describe: async (p, maker) => {
        const { attempt, loan } = await this.disbursements.unresolved(maker, p.attemptId);
        if (p.resolution === 'CONFIRM' && !p.reference) {
          throw new ApiError(400, 'Enter the core banking reference that proves the transfer.', 'reference');
        }
        return {
          resourceId: attempt.id,
          summary: `${p.resolution === 'CONFIRM' ? 'Confirm' : 'Fail'} disbursement of ${loan.loanNumber}`,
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
        return {
          sentence: `Approving will mark the disbursement of loan “${loan?.loanNumber ?? ''}” as ${confirm ? 'received' : 'failed'}.`,
          impact: confirm
            ? ['The loan starts as disbursed: the borrower owes it and its schedule runs from today.']
            : ["Recorded as failed: the provider's reserved funds are released and the borrower owes nothing."],
          rows: [
            oneOff(
              'Decision',
              text(confirm ? 'The money reached the borrower' : 'The money did not reach the borrower'),
            ),
            oneOff('Core banking reference', text(p.reference ?? attempt?.cbsReference, { mono: true })),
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
            ? { label: 'Loan', name: `${loan.loanNumber} · ${loan.borrowerName}`, href: `/lending/loans/${loan.id}` }
            : null,
          reason: p.note,
        };
      },
    };
    this.gate.register(handler as unknown as ApprovalHandler);
  }
}
