import { Inject, Injectable } from '@nestjs/common';
import type { RequestScope } from '#core/application/ports/approval.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { branchesOfUnits, unitKey } from '#modules/lending/domain/branches.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { BRANCH_DIRECTORY, type BranchDirectory } from './ports/branch-directory.port.js';
import { LENDING_DIRECTORY, type LendingDirectory } from './ports/lending-directory.port.js';
import {
  assertProviderAccess,
  PROVIDER_ATTRIBUTE,
  providerScopeOf,
  UNIT_ATTRIBUTE,
  unitsOf,
} from './staff-scope.js';

/** What a person may see of the lending records. Null: no limit. */
export interface StaffScope {
  providerId: string | null;
  /** Home branches of the borrowers they see; an empty list sees nobody. */
  branches: readonly string[] | null;
}

/**
 * Who may see which borrower's records. A record belongs to its provider and
 * to its borrower's home branch. A borrower whose branch is not known is seen
 * by staff of every branch only.
 */
@Injectable()
export class StaffAccess {
  constructor(
    @Inject(BRANCH_DIRECTORY) private readonly branches: BranchDirectory,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
  ) {}

  /** What to confine a query to. Districts are read now: a branch that moved is seen at once. */
  async scopeOf(principal: Principal): Promise<StaffScope> {
    return { providerId: providerScopeOf(principal), branches: await this.branchesOf(principal) };
  }

  async branchesOf(principal: Principal): Promise<readonly string[] | null> {
    const units = unitsOf(principal);
    if (!units) return null;
    const known = units.some((u) => u.kind === 'DISTRICT') ? await this.branches.branches() : [];
    return branchesOfUnits(units, known);
  }

  /** Whether a borrower belongs to the person's branches. */
  async seesBorrower(principal: Principal, borrowerId: string): Promise<boolean> {
    const branches = await this.branchesOf(principal);
    if (!branches) return true;
    const branch = await this.directory.borrowerBranch(borrowerId);
    return branch !== null && branches.includes(branch);
  }

  /** Throws 404 for a borrower outside the person's branches. */
  async assertBorrower(principal: Principal, borrowerId: string, resource = 'Borrower'): Promise<void> {
    if (!(await this.seesBorrower(principal, borrowerId))) {
      throw new ApiError(404, `${resource} not found.`);
    }
  }

  /** Throws 404 for a loan, application or payment outside the person's provider or branches. */
  async assertRecord(
    principal: Principal,
    record: { providerId: string; borrowerId: string },
    resource = 'Record',
  ): Promise<void> {
    assertProviderAccess(principal, record.providerId, resource);
    await this.assertBorrower(principal, record.borrowerId, resource);
  }

  /** The slices a maker–checker request about a borrower's record belongs to. */
  async requestScope(record: { providerId: string | null; borrowerId: string } | null): Promise<RequestScope> {
    const branch = record ? await this.directory.borrowerBranch(record.borrowerId) : null;
    const district = branch ? (await this.branches.branches()).find((b) => b.code === branch)?.district : null;
    return {
      [PROVIDER_ATTRIBUTE]: record?.providerId ?? null,
      [UNIT_ATTRIBUTE]: [
        ...(branch ? [unitKey({ kind: 'BRANCH', code: branch })] : []),
        ...(district ? [unitKey({ kind: 'DISTRICT', code: district })] : []),
      ],
    };
  }
}
