import { Injectable, Logger } from '@nestjs/common';
import type {
  TransactionManager,
  TransactionOptions,
} from '#core/application/ports/transaction.port.js';
import { withDeadlockRetry } from './deadlock-retry.js';
import { translatePrismaError } from './prisma-errors.js';
import { PrismaService } from './prisma.service.js';

/** TransactionManager backed by Prisma interactive transactions. */
@Injectable()
export class PrismaTransactionManager implements TransactionManager {
  private readonly logger = new Logger('Transactions');

  constructor(private readonly prisma: PrismaService) {}

  async run<T>(work: () => Promise<T>, options?: TransactionOptions): Promise<T> {
    const once = () => this.prisma.transaction(work, options);
    try {
      if (!options?.retryDeadlocks || this.prisma.inTransaction) return await once();
      return await withDeadlockRetry(once, (attempt) =>
        this.logger.warn({ attempt }, 'Deadlock: the transaction starts over'),
      );
    } catch (error) {
      throw translatePrismaError(error);
    }
  }

  afterCommit(work: () => void | Promise<void>): void {
    this.prisma.afterCommit(work);
  }
}
