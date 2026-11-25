export interface LendingBranch {
  code: string;
  name: string;
  district: string | null;
  /** Closed branches stay listed: their borrowers still owe. */
  active: boolean;
}

export interface LendingDistrict {
  code: string;
  name: string;
}

/** The bank's branches and the districts they belong to. */
export interface BranchDirectory {
  branches(locale?: string): Promise<LendingBranch[]>;
  districts(locale?: string): Promise<LendingDistrict[]>;
}

export const BRANCH_DIRECTORY = Symbol('BranchDirectory');
