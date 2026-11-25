import type { StaffScope } from '../application/staff-access.js';

type Scope = Partial<StaffScope>;

/** Borrowers of the branches a scope covers. */
export const borrowersIn = (scope: Pick<Scope, 'branches'>) =>
  scope.branches ? { branchCode: { in: [...scope.branches] } } : {};

/** Loans or applications a scope covers. Put it in an AND, next to other conditions on the borrower. */
export const recordsIn = (scope: Scope) => ({
  ...(scope.providerId ? { providerId: scope.providerId } : {}),
  ...(scope.branches ? { borrower: borrowersIn(scope) } : {}),
});
