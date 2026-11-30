import { Module } from '@nestjs/common';
import { BorrowersModule } from '../borrowers/borrowers.module.js';
import { CatalogueModule } from '../catalogue/catalogue.module.js';
import { LedgerModule } from '../ledger/ledger.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ServicingModule } from '../servicing/servicing.module.js';
import { ApplicationsUseCases } from './application/applications.use-cases.js';
import { Disbursements } from './application/disbursements.service.js';
import { EligibilityService } from './application/eligibility.service.js';
import { LoanOrigination } from './application/loan-origination.service.js';
import { OriginationApprovalHandlers } from './application/origination-approval.handlers.js';
import { APPLICATIONS } from './application/ports/application.repository.js';
import { DISBURSEMENT_ATTEMPTS } from './application/ports/disbursement-attempt.repository.js';
import { ORIGINATION_QUERIES } from './application/ports/origination-queries.port.js';
import { WaitingApplications } from './application/waiting-applications.service.js';
import {
  PrismaApplicationRepository,
  PrismaDisbursementAttemptRepository,
  PrismaOriginationQueries,
} from './infrastructure/prisma-origination.repositories.js';
import { ApplicationsController } from './presentation/applications.controller.js';

/**
 * Origination: eligibility (a pure decision over gathered facts), provider
 * credit, applications and their review (and those waiting for documents,
 * moved on once they are approved), loan creation against the
 * provider's fund, and disbursement through core banking — three-valued, with
 * operator resolution of the unknown under maker–checker.
 */
@Module({
  imports: [LedgerModule, CatalogueModule, NotificationsModule, BorrowersModule, ServicingModule],
  controllers: [ApplicationsController],
  providers: [
    { provide: APPLICATIONS, useClass: PrismaApplicationRepository },
    { provide: DISBURSEMENT_ATTEMPTS, useClass: PrismaDisbursementAttemptRepository },
    { provide: ORIGINATION_QUERIES, useClass: PrismaOriginationQueries },
    EligibilityService,
    LoanOrigination,
    Disbursements,
    ApplicationsUseCases,
    WaitingApplications,
    OriginationApprovalHandlers,
  ],
  exports: [EligibilityService, ApplicationsUseCases, Disbursements, WaitingApplications],
})
export class OriginationModule {}
