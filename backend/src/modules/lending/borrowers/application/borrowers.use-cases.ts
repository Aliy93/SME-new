import { Inject, Injectable } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { providerScopeOf } from '#modules/lending/kernel/application/staff-scope.js';
import type { BorrowerRecord } from '../domain/borrower.js';
import { BorrowerBanking } from './bank-accounts.service.js';
import { BorrowerDocuments } from './borrower-documents.service.js';
import { BorrowerIdentity } from './borrower-identity.service.js';
import { BORROWER_QUERIES, type BorrowerQueries } from './ports/borrower-queries.port.js';

/**
 * Borrowers as staff see them: the list, one borrower (accounts, phone
 * history, applications, uploaded data, documents), blocking, and the phone
 * change request. Provider staff see only borrowers who dealt with their
 * provider; blocking and phone changes are platform-wide, so platform staff only.
 */
@Injectable()
export class BorrowersUseCases {
  constructor(
    @Inject(BORROWER_QUERIES) private readonly queries: BorrowerQueries,
    private readonly identity: BorrowerIdentity,
    private readonly banking: BorrowerBanking,
    private readonly documents: BorrowerDocuments,
    private readonly audit: LendingAuditTrail,
  ) {}

  list(
    principal: Principal,
    filter: { search?: string; npl?: boolean; status?: string },
    page: number,
    pageSize: number,
  ) {
    return this.queries.page({ ...filter, providerId: providerScopeOf(principal) }, page, pageSize);
  }

  async find(principal: Principal, id: string): Promise<BorrowerRecord> {
    const borrower = await this.identity.find(id);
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
    const [accounts, applications, dataRows, documents] = await Promise.all([
      this.banking.accounts(id),
      this.queries.applications(id, scope, 20),
      this.queries.dataRows(phones, scope),
      this.documents.ofBorrower(principal, id),
    ]);
    return { borrower, phones, accounts, applications, dataRows, documents };
  }

  private assertPlatformStaff(principal: Principal, message: string) {
    if (providerScopeOf(principal)) throw new ApiError(403, message);
  }

  /**
   * A block stops new sign-ins and applications; it never touches loans
   * already on the books, which keep accruing and can still be repaid.
   */
  async setStatus(principal: Principal, id: string, status: 'ACTIVE' | 'BLOCKED', reason: string | null) {
    this.assertPlatformStaff(principal, 'Blocking applies across every provider, so only platform staff can do it.');
    if (status === 'BLOCKED' && (!reason || reason.trim().length < 5)) {
      throw new ApiError(400, 'Give a reason for blocking.', 'reason');
    }
    const borrower = await this.identity.find(id);
    await this.identity.setStatus(id, status);
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: status === 'BLOCKED' ? 'BORROWER_BLOCKED' : 'BORROWER_UNBLOCKED',
      entity: 'Borrower',
      entityId: id,
      details: { reason, phone: borrower.phoneNumber },
    });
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
