import { Injectable } from '@nestjs/common';
import { ApiError } from '#modules/lending/domain/errors.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type { LendingLocks } from '../application/ports/lending-locks.port.js';

const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * SQL Server application locks (`sp_getapplock`), owned by the ambient
 * transaction: taken on a name rather than on rows, held in the database (so
 * they serialise across instances), released at commit or rollback.
 * Return codes: 0 granted, 1 granted after waiting, negative refused.
 */
@Injectable()
export class SqlServerLendingLocks implements LendingLocks {
  constructor(private readonly prisma: PrismaService) {}

  async acquire(resource: string, timeoutMs: number = DEFAULT_TIMEOUT_MS): Promise<void> {
    if (!this.prisma.inTransaction) {
      throw new Error(`Lock ${resource} requested outside a transaction.`);
    }
    const rows = await this.prisma.db.$queryRaw<Array<{ rc: number }>>`
      DECLARE @rc int;
      EXEC @rc = sp_getapplock
        @Resource = ${resource},
        @LockMode = 'Exclusive',
        @LockOwner = 'Transaction',
        @LockTimeout = ${timeoutMs};
      SELECT @rc AS rc;`;
    const code = rows[0]?.rc ?? -999;
    if (code < 0) {
      throw new ApiError(
        503,
        'The system is busy with this record. Please try again in a moment.',
      );
    }
  }
}
