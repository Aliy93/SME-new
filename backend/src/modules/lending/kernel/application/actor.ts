import type { ApprovalExecution } from '#core/application/ports/approval.port.js';
import type { Principal } from '#core/application/security/principal.js';

/**
 * Who performed a lending action, as journals, receipts and audit entries
 * record it: a staff member, a borrower, the system (scheduled maintenance)
 * or an external caller (the payment gateway).
 */
export interface LendingActor {
  id: string;
  name?: string | null;
  type: 'ADMIN' | 'BORROWER' | 'SYSTEM' | 'EXTERNAL';
}

export const SYSTEM_ACTOR: LendingActor = { id: 'SYSTEM', name: 'System', type: 'SYSTEM' };

export function staffActorOf(principal: Principal): LendingActor {
  return { id: principal.userId, name: principal.username, type: 'ADMIN' };
}

/**
 * Who asked for a change, as records that name the maker show it: the full
 * name the approval request was recorded with, the sign-in name otherwise.
 */
export function makerName(maker: Principal, context?: ApprovalExecution): string {
  return context?.maker?.name ?? maker.username;
}

/**
 * The person who applies an approved change: the checker who approved it, as
 * SME recorded it (journals name whoever authorised the posting); the maker
 * when the change applies directly.
 */
export function applyingActor(maker: Principal, context?: ApprovalExecution): LendingActor {
  return context
    ? { id: context.checker.id, name: context.checker.name, type: 'ADMIN' }
    : staffActorOf(maker);
}
