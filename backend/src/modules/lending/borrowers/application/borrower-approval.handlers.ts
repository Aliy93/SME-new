import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalHandler,
} from '#core/application/ports/approval.port.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { lendingCheckers } from '#modules/lending/domain/access/lending-permissions.js';
import { applyingActor } from '#modules/lending/kernel/application/actor.js';
import { text } from '#modules/lending/kernel/application/approval-display.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { BorrowerIdentity } from './borrower-identity.service.js';
import { BorrowersUseCases } from './borrowers.use-cases.js';

export const PHONE_CHANGE_ACTION = 'lending.borrowers.phone-change';

interface PhoneChangePayload {
  borrowerId: string;
  newPhoneNumber: string;
  reason: string;
}

/**
 * Moves a borrower onto a new phone number. Sign-in recognises most changed
 * numbers through the bank account they hold; this is for the rest (a new
 * account too, a recycled old number, an account two people hold). It needs a
 * second person because it decides whose loans somebody can see and repay.
 */
@Injectable()
export class BorrowerApprovalHandlers implements OnModuleInit {
  constructor(
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
    private readonly borrowers: BorrowersUseCases,
    private readonly identity: BorrowerIdentity,
    private readonly audit: LendingAuditTrail,
  ) {}

  onModuleInit(): void {
    const handler: ApprovalHandler<PhoneChangePayload> = {
      action: PHONE_CHANGE_ACTION,
      resourceType: 'Borrower',
      checkerPermissions: lendingCheckers('borrowers'),
      mandatory: true,
      scope: () => Promise.resolve({ providerId: null }),
      describe: async (p, maker) => {
        const borrower = await this.borrowers.checkPhoneChange(maker, p.borrowerId, p.newPhoneNumber);
        return {
          resourceId: p.borrowerId,
          summary: `Move ${borrower.fullName ?? borrower.phoneNumber} to ${p.newPhoneNumber}`,
          before: { phoneNumber: borrower.phoneNumber },
          after: { phoneNumber: p.newPhoneNumber },
        };
      },
      execute: async (p, maker, context) => {
        const actor = applyingActor(maker, context);
        const borrower = await this.identity.find(p.borrowerId);
        if (borrower.phoneNumber === p.newPhoneNumber) {
          throw new ApiError(400, 'That is already this borrower’s number.');
        }
        const { merge } = await this.identity.linkPhone(p.borrowerId, p.newPhoneNumber, 'APPROVAL', actor);
        await this.audit.record({
          actorId: actor.id,
          actorName: actor.name,
          actorType: actor.type,
          action: 'BORROWER_PHONE_CHANGED',
          entity: 'Borrower',
          entityId: p.borrowerId,
          details: {
            previousPhone: borrower.phoneNumber,
            newPhone: p.newPhoneNumber,
            reason: p.reason,
            absorbedDuplicate: merge,
          },
        });
        return p.newPhoneNumber;
      },
      present: async (p, request) => {
        const borrower = await this.identity.find(p.borrowerId).catch(() => null);
        const occupant = await this.identity.resolveByPhone(p.newPhoneNumber);
        const impact = [
          'The borrower signs in with the new number and sees their loans there. The old number stays on record but no longer signs in, and sessions opened with it end.',
        ];
        if (occupant && occupant.id !== p.borrowerId) {
          impact.push(
            'Another borrower record already uses the new number; approving combines the two into this borrower.',
          );
        }
        const before = borrower?.phoneNumber ?? (request.before?.phoneNumber as string | undefined);
        const name = borrower?.fullName ?? borrower?.phoneNumber ?? 'the borrower';
        return {
          sentence: `Approving will change the phone number of “${name}”.`,
          impact,
          rows: [
            {
              label: 'Phone number',
              before: text(before, { mono: true }),
              after: text(p.newPhoneNumber, { mono: true }),
              changed: true,
            },
          ],
          comparedWith: request.status === 'PENDING' ? 'NOW' : 'AT_REQUEST',
          drifted: false,
          subject: borrower ? { label: 'Borrower', name, href: consolePages.borrower(p.borrowerId) } : null,
          reason: p.reason,
        };
      },
    };
    this.gate.register(handler as unknown as ApprovalHandler);
  }
}
