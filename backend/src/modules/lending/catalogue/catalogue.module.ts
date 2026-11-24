import { Module } from '@nestjs/common';
import { LedgerModule } from '../ledger/ledger.module.js';
import { CatalogueApprovalHandlers } from './application/catalogue-approval.handlers.js';
import { CatalogueQueriesFacade } from './application/catalogue-queries.facade.js';
import { DocumentTypesUseCases } from './application/document-types.use-cases.js';
import { EligibilityListsUseCases } from './application/eligibility-lists.use-cases.js';
import { CATALOGUE_QUERIES } from './application/ports/catalogue-queries.port.js';
import { ProductsUseCases } from './application/products.use-cases.js';
import { ProvidersUseCases } from './application/providers.use-cases.js';
import { ScoringUseCases } from './application/scoring.use-cases.js';
import { TaxesUseCases } from './application/taxes.use-cases.js';
import {
  DATA_SETS,
  DOCUMENT_TYPES,
  ELIGIBILITY_LISTS,
  PRODUCTS,
  PROVIDERS,
  SCORING_MODELS,
  TAX_RULES,
  TERMS,
} from './domain/catalogue.repositories.js';
import { PrismaCatalogueQueries } from './infrastructure/prisma-catalogue.queries.js';
import {
  PrismaDataSetRepository,
  PrismaDocumentTypeRepository,
  PrismaEligibilityListRepository,
  PrismaProductRepository,
  PrismaProviderRepository,
  PrismaScoringModelRepository,
  PrismaTaxRuleRepository,
  PrismaTermsRepository,
} from './infrastructure/prisma-catalogue.repositories.js';
import {
  CreditScoringController,
  EligibilityListsController,
} from './presentation/lists-and-scoring.controllers.js';
import { ProductsController } from './presentation/products.controller.js';
import { ProvidersController } from './presentation/providers.controller.js';
import {
  DocumentTypesController,
  TaxesController,
} from './presentation/taxes-and-documents.controllers.js';

/**
 * The lending catalogue: providers (and their terms), products (pricing,
 * tiers, cycles, who may take them), taxes, document types, customer lists and
 * credit scoring set-up. Every pricing or eligibility change is maker–checker.
 */
@Module({
  imports: [LedgerModule],
  controllers: [
    ProvidersController,
    ProductsController,
    TaxesController,
    DocumentTypesController,
    EligibilityListsController,
    CreditScoringController,
  ],
  providers: [
    { provide: PROVIDERS, useClass: PrismaProviderRepository },
    { provide: PRODUCTS, useClass: PrismaProductRepository },
    { provide: TAX_RULES, useClass: PrismaTaxRuleRepository },
    { provide: DOCUMENT_TYPES, useClass: PrismaDocumentTypeRepository },
    { provide: ELIGIBILITY_LISTS, useClass: PrismaEligibilityListRepository },
    { provide: DATA_SETS, useClass: PrismaDataSetRepository },
    { provide: SCORING_MODELS, useClass: PrismaScoringModelRepository },
    { provide: TERMS, useClass: PrismaTermsRepository },
    { provide: CATALOGUE_QUERIES, useClass: PrismaCatalogueQueries },
    ProvidersUseCases,
    ProductsUseCases,
    TaxesUseCases,
    DocumentTypesUseCases,
    EligibilityListsUseCases,
    ScoringUseCases,
    CatalogueQueriesFacade,
    CatalogueApprovalHandlers,
  ],
  exports: [
    ProvidersUseCases,
    ProductsUseCases,
    TaxesUseCases,
    DocumentTypesUseCases,
    EligibilityListsUseCases,
    ScoringUseCases,
    PROVIDERS,
    PRODUCTS,
    DOCUMENT_TYPES,
    TERMS,
    SCORING_MODELS,
    TAX_RULES,
  ],
})
export class CatalogueModule {}
