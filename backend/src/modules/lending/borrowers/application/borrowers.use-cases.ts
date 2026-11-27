import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import {
  BORROWER_SESSIONS,
  type BorrowerSessions,
} from '#modules/lending/kernel/application/ports/borrower-sessions.port.js';
import {
  BRANCH_DIRECTORY,
  type BranchDirectory,
  type LendingBranch,
} from '#modules/lending/kernel/application/ports/branch-directory.port.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { isConfined, providerScopeOf } from '#modules/lending/kernel/application/staff-scope.js';
import type { BorrowerRecord } from '../domain/borrower.js';
import { BorrowerBanking } from './bank-accounts.service.js';
import { BorrowerDocuments } from './borrower-documents.service.js';
import { BorrowerIdentity } from './borrower-identity.service.js';
import { BORROWER_QUERIES, type BorrowerQueries } from './ports/borrower-queries.port.js';

/**
 * Borrowers as staff see them: the list, one borrower (accounts, phone
 * history, applications, uploaded data, documents), blocking, and the phone
 * change request. Provider staff see only borrowers who dealt with their
 * provider, branch staff those of their branches; blocking, the branch and
 * phone changes are platform-wide, so platform staff only.
 */
@Injectable()
export class BorrowersUseCases {
  private readonly logger = new Logger('Borrowers');

  constructor(
    @Inject(BORROWER_QUERIES) private readonly queries: BorrowerQueries,
    @Inject(BORROWER_SESSIONS) private readonly sessions: BorrowerSessions,
    private readonly identity: BorrowerIdentity,
    private readonly banking: BorrowerBanking,
    private readonly documents: BorrowerDocuments,
    private readonly audit: LendingAuditTrail,
    private readonly access: StaffAccess,
    @Inject(BRANCH_DIRECTORY) private readonly branches: BranchDirectory,
  ) {}

  async list(
    principal: Principal,
    filter: { search?: string; npl?: boolean; status?: string },
    page: number,
    pageSize: number,
  ) {
    return this.queries.page({ ...filter, ...(await this.access.scopeOf(principal)) }, page, pageSize);
  }

  async find(principal: Principal, id: string): Promise<BorrowerRecord> {
    const borrower = await this.identity.find(id);
    await this.access.assertBorrower(principal, id);
    const scope = providerScopeOf(principal);
    if (scope && !(await this.documents.knownToProvider(id, scope))) {
      throw new ApiError(404, 'Borrower not found.');
    }
    return borrower;
  }

  async detail(principal: Principal, id: string) {
    const borrower = await this.find(principal, id);
    const scope = providerScopeOf(principal);
    const phones = await this.identity.phoneNumbers(borrower);
    const [accounts, applications, dataRows, documents, branch] = await Promise.all([
      this.banking.accounts(id),
      this.queries.applications(id, scope, 20),
      this.queries.dataRows(phones, scope),
      this.documents.ofBorrower(principal, id),
      this.branch(borrower.branchCode),
    ]);
    return { borrower, phones, accounts, applications, dataRows, documents, branch };
  }

  private async branch(code: string | null): Promise<LendingBranch | null> {
    if (!code) return null;
    return (await this.branches.branches()).find((b) => b.code === code) ?? null;
  }

  /**
   * Says which branch a borrower belongs to, when core banking does not or is
   * wrong. Null hands it back to core banking. Not for staff confined to some
   * branches: they would take the borrower from the others.
   */
  async setBranch(principal: Principal, id: string, branchCode: string | null): Promise<void> {
    this.assertPlatformStaff(principal, 'Only staff who see every branch can move a borrower to another one.');
    const borrower = await this.identity.find(id);
    if (branchCode !== null && !(await this.branch(branchCode))) {
      throw new ApiError(400, 'That branch is not on the list of branches.', 'branchCode');
    }
    if (branchCode === borrower.branchCode && borrower.branchSource === 'STAFF') return;
    await this.identity.setBranch(id, branchCode);
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'BORROWER_BRANCH_CHANGED',
      entity: 'Borrower',
      entityId: id,
      details: { from: borrower.branchCode, branchCode, source: branchCode ? 'STAFF' : null },
    });
    // Handed back to core banking: ask it now, so the borrower is not without
    // a branch (and out of sight of that branch's staff) until the next sign-in.
    if (branchCode === null) await this.banking.relearnBranch(id);
  }

  private assertPlatformStaff(principal: Principal, message: string) {
    if (isConfined(principal)) throw new ApiError(403, message);
  }

  /**
   * A block ends the borrower's sessions and stops new sign-ins and
   * applications; it never touches loans already on the books, which keep
   * accruing and can still be repaid.
   */
  async setStatus(principal: Principal, id: string, status: 'ACTIVE' | 'BLOCKED', reason: string | null) {
    this.assertPlatformStaff(principal, 'Blocking applies across every provider, so only platform staff can do it.');
    if (status === 'BLOCKED' && (!reason || reason.trim().length < 5)) {
      throw new ApiError(400, 'Give a reason for blocking.', 'reason');
    }
    const borrower = await this.identity.find(id);
    await this.identity.setStatus(id, status);
    const sessionsEnded = status === 'BLOCKED' ? await this.endSessions(id) : undefined;
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: status === 'BLOCKED' ? 'BORROWER_BLOCKED' : 'BORROWER_UNBLOCKED',
      entity: 'Borrower',
      entityId: id,
      details: { reason, phone: borrower.phoneNumber, sessionsEnded },
    });
  }

  /** A store that is down does not undo the block: every request checks the status too. */
  private async endSessions(borrowerId: string): Promise<number | undefined> {
    try {
      return await this.sessions.endAll(borrowerId);
    } catch (error) {
      this.logger.error({ err: error, borrowerId }, 'Could not end the borrower’s sessions');
      return undefined;
    }
  }

  /**
   * Checks a phone change before it goes to a checker: a real new number, and
   * no other borrower with loans of their own already on it.
   */
  async checkPhoneChange(principal: Principal, id: string, newPhoneNumber: string): Promise<BorrowerRecord> {
    this.assertPlatformStaff(
      principal,
      'A phone number belongs to the borrower across every provider, so only platform staff can change it.',
    );
    const borrower = await this.identity.find(id);
    if (borrower.mergedIntoId) throw new ApiError(409, 'This record has been merged into another borrower.');
    if (newPhoneNumber === borrower.phoneNumber) {
      throw new ApiError(400, 'That is already this borrower’s number.', 'newPhoneNumber');
    }
    const occupant = await this.identity.resolveByPhone(newPhoneNumber);
    if (occupant && occupant.id !== id && (await this.identity.loanCount(occupant.id)) > 0) {
      throw new ApiError(
        409,
        'That number already belongs to a borrower with loans of their own. Confirm they are the same person before merging the records.',
        'newPhoneNumber',
      );
    }
    return borrower;
  }
}
