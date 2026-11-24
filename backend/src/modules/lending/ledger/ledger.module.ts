import { Module } from '@nestjs/common';
import { AccountingApprovalHandlers } from './application/accounting-approval.handlers.js';
import { AccountingUseCases } from './application/accounting.use-cases.js';
import { LedgerPosting } from './application/ledger-posting.service.js';
import { LEDGER_QUERIES } from './application/ports/ledger-queries.port.js';
import { LEDGER } from './application/ports/ledger.repository.js';
import { PrismaLedgerQueries } from './infrastructure/prisma-ledger.queries.js';
import { PrismaLedgerRepository } from './infrastructure/prisma-ledger.repository.js';
import { AccountingController } from './presentation/accounting.controller.js';

/**
 * The provider books: a double-entry ledger per provider (chart of accounts,
 * immutable journals, cached balances), its verification and exports, and
 * the hand postings (capital, tax remittance) under maker–checker.
 * LedgerPosting is what origination and servicing post through.
 */
@Module({
  controllers: [AccountingController],
  providers: [
    { provide: LEDGER, useClass: PrismaLedgerRepository },
    { provide: LEDGER_QUERIES, useClass: PrismaLedgerQueries },
    LedgerPosting,
    AccountingUseCases,
    AccountingApprovalHandlers,
  ],
  exports: [LedgerPosting, AccountingUseCases],
})
export class LedgerModule {}
