import { Module } from '@nestjs/common';
import { CatalogueModule } from '../catalogue/catalogue.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { BorrowerBanking } from './application/bank-accounts.service.js';
import { BorrowerApprovalHandlers } from './application/borrower-approval.handlers.js';
import { BorrowerDocuments } from './application/borrower-documents.service.js';
import { BorrowerIdentity } from './application/borrower-identity.service.js';
import { BorrowerSignIn } from './application/borrower-sign-in.service.js';
import { BorrowerUploads } from './application/borrower-uploads.service.js';
import { BorrowersUseCases } from './application/borrowers.use-cases.js';
import { BORROWER_DOCUMENTS } from './application/ports/borrower-document.repository.js';
import { BORROWER_QUERIES } from './application/ports/borrower-queries.port.js';
import { BORROWERS } from './application/ports/borrower.repository.js';
import { UPLOAD_STORE } from './application/ports/upload-store.port.js';
import { KvUploadStore } from './infrastructure/kv-upload-store.js';
import { PrismaBorrowerDocumentRepository } from './infrastructure/prisma-borrower-document.repository.js';
import { PrismaBorrowerQueries } from './infrastructure/prisma-borrower.queries.js';
import { PrismaBorrowerRepository } from './infrastructure/prisma-borrower.repository.js';
import { BorrowersController } from './presentation/borrowers.controller.js';
import { DocumentsController } from './presentation/documents.controller.js';

/**
 * Borrowers: identity across phone numbers (history, account-based
 * recognition, merging duplicates), verified bank accounts and core-banking
 * figures, documents (sent whole or in pieces) and their review, sign-in,
 * blocking, phone change.
 */
@Module({
  imports: [CatalogueModule, NotificationsModule],
  controllers: [BorrowersController, DocumentsController],
  providers: [
    { provide: BORROWERS, useClass: PrismaBorrowerRepository },
    { provide: BORROWER_DOCUMENTS, useClass: PrismaBorrowerDocumentRepository },
    { provide: BORROWER_QUERIES, useClass: PrismaBorrowerQueries },
    { provide: UPLOAD_STORE, useClass: KvUploadStore },
    BorrowerIdentity,
    BorrowerBanking,
    BorrowerDocuments,
    BorrowerUploads,
    BorrowersUseCases,
    BorrowerSignIn,
    BorrowerApprovalHandlers,
  ],
  exports: [BorrowerIdentity, BorrowerBanking, BorrowerDocuments, BorrowerUploads, BorrowerSignIn, BorrowersUseCases],
})
export class BorrowersModule {}
