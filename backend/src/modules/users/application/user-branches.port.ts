import { ValidationError } from '#core/domain/errors/app-error.js';

export const USER_BRANCHES = Symbol('USER_BRANCHES');

/** The bank's branches, as staff accounts are placed in them. */
export interface UserBranches {
  /** Is `code` a branch an account may be placed in now: on the list and open? */
  isOpen(code: string): Promise<boolean>;
}

/**
 * Refuses a branch that is not on the list or is closed. Only a new branch is
 * checked: an account keeps the code it has after its branch closes.
 */
export async function assertOpenBranch(
  branches: UserBranches | undefined,
  code: string | null | undefined,
): Promise<void> {
  if (!code || !branches || (await branches.isOpen(code))) return;
  throw new ValidationError([
    { field: 'branchCode', message: `${code} is not an open branch on the list of branches.` },
  ]);
}
