import { Injectable } from '@nestjs/common';
import { NotFoundError } from '#core/domain/errors/app-error.js';
import { ReferenceDataUseCases } from '#modules/reference-data/application/reference-data.use-cases.js';
import type { UserBranches } from '../application/user-branches.port.js';

/** The branches list under Reference data: the one the console's branch picker offers. */
@Injectable()
export class ReferenceUserBranches implements UserBranches {
  constructor(private readonly lists: ReferenceDataUseCases) {}

  async isOpen(code: string): Promise<boolean> {
    try {
      // Effective items only: active and inside their validity dates.
      return (await this.lists.lookup('branches')).some((branch) => branch.code === code);
    } catch (error) {
      // Without a list of branches there is nothing to check a code against.
      if (error instanceof NotFoundError) return true;
      throw error;
    }
  }
}
