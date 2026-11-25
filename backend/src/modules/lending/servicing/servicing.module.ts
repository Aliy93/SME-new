import { Module } from '@nestjs/common';
import { CatalogueModule } from '../catalogue/catalogue.module.js';
import { LedgerModule } from '../ledger/ledger.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { LoanBook } from './application/loan-book.service.js';
import { LoanStatementSource, RepaymentReceiptSource } from './application/loan-documents.source.js';
import { PAYMENT_INTENTS } from './application/ports/payment-intent.repository.js';
import { LOANS } from './application/ports/loan.repository.js';
import { REPAYMENT_EVIDENCE } from './application/ports/repayment-evidence.repository.js';
import { REPAYMENTS } from './application/ports/repayment.repository.js';
import { SERVICING_QUERIES } from './application/ports/servicing-queries.port.js';
import { RepaymentEvidence } from './application/repayment-evidence.service.js';
import { ServicingApprovalHandlers } from './application/servicing-approval.handlers.js';
import { ServicingUseCases } from './application/servicing.use-cases.js';
import { WalletPayments } from './application/wallet-payments.service.js';
import { PrismaLoanRepository } from './infrastructure/prisma-loan.repository.js';
import { PrismaPaymentIntentRepository } from './infrastructure/prisma-payment-intent.repository.js';
import { PrismaRepaymentEvidenceRepository } from './infrastructure/prisma-repayment-evidence.repository.js';
import { PrismaRepaymentRepository } from './infrastructure/prisma-repayment.repository.js';
import { PrismaServicingQueries } from './infrastructure/prisma-servicing.queries.js';
import { LoansController } from './presentation/loans.controller.js';

/**
 * The loan book after disbursement: loans and installments, accrual and NPL
 * classification, repayments (manual and wallet), reversals, write-offs and
 * refunds — every movement posted to the provider's ledger.
 */
@Module({
  imports: [LedgerModule, CatalogueModule, NotificationsModule],
  controllers: [LoansController],
  providers: [
    { provide: LOANS, useClass: PrismaLoanRepository },
    { provide: REPAYMENTS, useClass: PrismaRepaymentRepository },
    { provide: PAYMENT_INTENTS, useClass: PrismaPaymentIntentRepository },
    { provide: REPAYMENT_EVIDENCE, useClass: PrismaRepaymentEvidenceRepository },
    { provide: SERVICING_QUERIES, useClass: PrismaServicingQueries },
    LoanBook,
    WalletPayments,
    RepaymentEvidence,
    ServicingUseCases,
    ServicingApprovalHandlers,
    // Loan statements and repayment receipts as PDF (GET /documents/{source}/{id}/pdf).
    LoanStatementSource,
    RepaymentReceiptSource,
  ],
  exports: [LOANS, REPAYMENTS, LoanBook, WalletPayments, RepaymentEvidence, ServicingUseCases],
})
export class ServicingModule {}
