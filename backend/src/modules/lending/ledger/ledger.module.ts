import { Module } from '@nestjs/common';
import { AccountingApprovalHandlers } from './application/accounting-approval.handlers.js';
import { AccountingUseCases } from './application/accounting.use-cases.js';
import { CollectionTransferApprovalHandlers } from './application/collection-transfer-approval.handlers.js';
import { CollectionTransfers } from './application/collection-transfers.use-cases.js';
import { LedgerPosting } from './application/ledger-posting.service.js';
import { COLLECTION_TRANSFERS } from './application/ports/collection-transfer.repository.js';
import { LEDGER_QUERIES } from './application/ports/ledger-queries.port.js';
import { LEDGER } from './application/ports/ledger.repository.js';
import { PrismaCollectionTransferRepository } from './infrastructure/prisma-collection-transfer.repository.js';
import { PrismaLedgerQueries } from './infrastructure/prisma-ledger.queries.js';
import { PrismaLedgerRepository } from './infrastructure/prisma-ledger.repository.js';
import { AccountingController } from './presentation/accounting.controller.js';
import { CollectionTransfersController } from './presentation/collection-transfers.controller.js';

/**
 * The provider books: a double-entry ledger per provider (chart of accounts,
 * immutable journals, cached balances), its verification and exports, and
 * the hand postings (capital, tax remittance, transfers of collected income)
 * under maker–checker.
 * LedgerPosting is what origination and servicing post through.
 */
@Module({
  controllers: [AccountingController, CollectionTransfersController],
  providers: [
    { provide: LEDGER, useClass: PrismaLedgerRepository },
    { provide: LEDGER_QUERIES, useClass: PrismaLedgerQueries },
    { provide: COLLECTION_TRANSFERS, useClass: PrismaCollectionTransferRepository },
    LedgerPosting,
    AccountingUseCases,
    AccountingApprovalHandlers,
    CollectionTransfers,
    CollectionTransferApprovalHandlers,
  ],
  exports: [LedgerPosting, AccountingUseCases],
})
export class LedgerModule {}
