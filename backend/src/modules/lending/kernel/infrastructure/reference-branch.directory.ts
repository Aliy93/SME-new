import { Injectable } from '@nestjs/common';
import { NotFoundError } from '#core/domain/errors/app-error.js';
import {
  ReferenceDataUseCases,
  type LookupOption,
} from '#modules/reference-data/application/reference-data.use-cases.js';
import { branchCodeOf } from '#modules/lending/domain/branches.js';
import type { BranchDirectory, LendingBranch, LendingDistrict } from '../application/ports/branch-directory.port.js';

/** The reference list of branches; its items point to the list of districts. */
const BRANCHES = 'branches';

/** Branches and districts as the bank keeps them under Reference data. */
@Injectable()
export class ReferenceBranchDirectory implements BranchDirectory {
  constructor(private readonly lists: ReferenceDataUseCases) {}

  async branches(locale?: string): Promise<LendingBranch[]> {
    return (await this.items(BRANCHES, locale)).flatMap((item) => {
      const code = branchCodeOf(item.code);
      return code
        ? [{ code, name: item.label, district: branchCodeOf(item.parentCode), active: item.active }]
        : [];
    });
  }

  async districts(locale?: string): Promise<LendingDistrict[]> {
    const type = await this.orNull(() => this.lists.getType(BRANCHES));
    if (!type?.parentTypeCode) return [];
    return (await this.items(type.parentTypeCode, locale)).flatMap((item) => {
      const code = branchCodeOf(item.code);
      return code ? [{ code, name: item.label }] : [];
    });
  }

  private async items(list: string, locale?: string): Promise<LookupOption[]> {
    return (await this.orNull(() => this.lists.lookup(list, { locale, includeInactive: true }))) ?? [];
  }

  /** A list nobody has made yet is an empty one. */
  private async orNull<T>(read: () => Promise<T>): Promise<T | null> {
    try {
      return await read();
    } catch (error) {
      if (error instanceof NotFoundError) return null;
      throw error;
    }
  }
}
