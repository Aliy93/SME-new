import { Module } from '@nestjs/common';
import { BorrowersModule } from './borrowers/borrowers.module.js';
import { CampaignsModule } from './campaigns/campaigns.module.js';
import { CatalogueModule } from './catalogue/catalogue.module.js';
import { LendingKernelModule } from './kernel/lending-kernel.module.js';
import { LedgerModule } from './ledger/ledger.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OriginationModule } from './origination/origination.module.js';
import { AdoptionModule } from './adoption/adoption.module.js';
import { BorrowerAppModule } from './borrower-app/borrower-app.module.js';
import { OperationsModule } from './operations/operations.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { ServicingModule } from './servicing/servicing.module.js';
import { StaffModule } from './staff/staff.module.js';

/**
 * SME Lending on AppCore. Each feature is a module with its own domain,
 * application (use cases, ports, approval handlers), infrastructure (Prisma
 * repositories, adapters) and presentation (controllers, DTOs):
 *
 *   kernel/      ports every feature uses: locks, numbering, core banking,
 *                payment gateway, super app, SMS, borrower files and sessions,
 *                rate limits, staff scope, lending settings, audit
 *   ledger/      double-entry books per provider, verification, exports
 *   catalogue/   providers, products, taxes, document types, customer lists,
 *                credit scoring set-up
 *   notifications/  borrower SMS templates (en/am), delivery log, notifier
 *   campaigns/   SMS campaigns to groups of borrowers, and their consent
 *   borrowers/   identity across phone numbers, bank accounts, core-banking
 *                figures, documents and review, sign-in, phone change
 *   servicing/   the loan book: accrual, repayments (manual, wallet), reversal,
 *                write-off, refund, NPL flags
 *   origination/ eligibility, provider credit, applications and review, loan
 *                creation, disbursement and its resolution
 *
 * domain/ at this level holds the rules the features share (money, business
 * dates, the loan engine, scoring, terms).
 */
@Module({
  imports: [LendingKernelModule, LedgerModule, CatalogueModule, NotificationsModule, BorrowersModule, CampaignsModule, ServicingModule, OriginationModule, BorrowerAppModule, OperationsModule, ReportsModule, AdoptionModule, StaffModule],
})
export class LendingModule {}
