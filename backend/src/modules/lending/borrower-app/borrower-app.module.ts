import { Module } from '@nestjs/common';
import { BorrowersModule } from '../borrowers/borrowers.module.js';
import { CampaignsModule } from '../campaigns/campaigns.module.js';
import { CatalogueModule } from '../catalogue/catalogue.module.js';
import { OriginationModule } from '../origination/origination.module.js';
import { ServicingModule } from '../servicing/servicing.module.js';
import { BorrowerAppUseCases } from './application/borrower-app.use-cases.js';
import { BORROWER_APP_QUERIES } from './application/ports/borrower-app-queries.port.js';
import { PrismaBorrowerAppQueries } from './infrastructure/prisma-borrower-app.queries.js';
import { BorrowerAppController } from './presentation/borrower-app.controller.js';
import { BorrowerAuthController } from './presentation/borrower-auth.controller.js';
import { BorrowerSessionGuard } from './presentation/borrower-session.guard.js';

/**
 * The borrower app's API, reached through the BFF: sign-in by super-app token
 * (or the development test sign-in), then everything scoped to the borrower
 * in the signed session. Composes the other lending features.
 */
@Module({
  imports: [BorrowersModule, CampaignsModule, CatalogueModule, OriginationModule, ServicingModule],
  controllers: [BorrowerAuthController, BorrowerAppController],
  providers: [
    { provide: BORROWER_APP_QUERIES, useClass: PrismaBorrowerAppQueries },
    BorrowerAppUseCases,
    BorrowerSessionGuard,
  ],
})
export class BorrowerAppModule {}
