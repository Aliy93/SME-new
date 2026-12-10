import { Inject, Injectable } from '@nestjs/common';
import { toCents } from '#modules/lending/domain/money.js';
import type { ScoringOperator, ScoringParameterInput } from '#modules/lending/domain/scoring.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import { BorrowerBanking } from '#modules/lending/borrowers/application/bank-accounts.service.js';
import { BorrowerIdentity } from '#modules/lending/borrowers/application/borrower-identity.service.js';
import { EligibilityListsUseCases } from '#modules/lending/catalogue/application/eligibility-lists.use-cases.js';
import {
  PRODUCTS,
  PROVIDERS,
  SCORING_MODELS,
  type ProductRepository,
  type ProviderRepository,
  type ScoringModelRepository,
} from '#modules/lending/catalogue/domain/catalogue.repositories.js';
import type { LoanProduct } from '#modules/lending/catalogue/domain/product.entity.js';
import {
  buildFeatures,
  decideEligibility,
  type BorrowerFeatures,
  type EligibilityResult,
  type ProductFacts,
} from '../domain/eligibility.js';
import { ORIGINATION_QUERIES, type OriginationQueries } from './ports/origination-queries.port.js';

export interface EligibilityBorrower {
  id: string;
  phoneNumber: string;
  status: string;
  isNpl: boolean;
}

/**
 * Whether a borrower may borrow from a product, and how much: the facts are
 * gathered here (through the catalogue, borrower and loan-book ports) and the
 * decision is the domain's. Callers that act on the answer evaluate it inside
 * a transaction holding the borrower lock.
 */
@Injectable()
export class EligibilityService {
  constructor(
    @Inject(PRODUCTS) private readonly products: ProductRepository,
    @Inject(PROVIDERS) private readonly providers: ProviderRepository,
    @Inject(SCORING_MODELS) private readonly scoring: ScoringModelRepository,
    @Inject(ORIGINATION_QUERIES) private readonly queries: OriginationQueries,
    private readonly lists: EligibilityListsUseCases,
    private readonly identity: BorrowerIdentity,
    private readonly banking: BorrowerBanking,
    private readonly settings: LendingSettings,
  ) {}

  /** Everything a scoring rule may refer to, for this borrower at this provider. */
  async features(borrower: { id: string; phoneNumber: string }, providerId: string): Promise<BorrowerFeatures> {
    // Data rows are keyed by phone number: match every number the borrower has used.
    const numbers = await this.identity.phoneNumbers(borrower);
    const [rows, bank, loans] = await Promise.all([
      this.queries.dataRows(numbers, providerId),
      this.banking.profileValues(borrower.id),
      this.queries.loanHistory(borrower.id),
    ]);
    return buildFeatures(rows, bank, loans);
  }

  /** The provider's scoring model in the form scoring reads. */
  async scoringModel(providerId: string): Promise<ScoringParameterInput[]> {
    const stored = await this.scoring.get(providerId);
    return stored.map((p) => ({
      name: p.name,
      weight: p.weight,
      rules: p.rules.map((r) => ({
        field: r.field,
        operator: r.operator as ScoringOperator,
        value: r.value,
        score: r.score,
      })),
    }));
  }

  private async productFacts(product: LoanProduct | null): Promise<ProductFacts | null> {
    if (!product) return null;
    const provider = await this.providers.findById(product.providerId);
    const d = product.definition();
    return {
      id: product.id,
      name: product.name,
      providerId: product.providerId,
      available: product.status === 'ACTIVE' && provider?.status === 'ACTIVE',
      minAmount: toCents(d.minAmount),
      maxAmount: toCents(d.maxAmount),
      allowConcurrentLoans: d.allowConcurrentLoans,
      requiresScoring: d.requiresScoring,
      eligibilityListId: d.eligibilityListId,
      eligibilityFilter: d.eligibilityFilter,
      cycleUnreadable: product.cycleUnreadable,
      cycle: d.cycleConfig,
      tiers: product.tiers,
    };
  }

  async evaluate(
    borrower: EligibilityBorrower,
    productId: string,
    options: { excludeApplicationId?: string } = {},
  ): Promise<EligibilityResult> {
    const product = await this.products.findById(productId);
    const facts = await this.productFacts(product);
    const [applicationsEnabled, disbursementsEnabled, refuseAfterWriteOff, maxOpenLoans] = await Promise.all([
      this.settings.applicationsEnabled(),
      this.settings.disbursementsEnabled(),
      this.settings.refuseAfterWriteOff(),
      this.settings.maxOpenLoansPerBorrower(),
    ]);
    if (!facts) {
      return decideEligibility({
        product: null,
        settings: { applicationsEnabled, disbursementsEnabled, refuseAfterWriteOff, maxOpenLoans },
        borrower,
        writtenOffLoans: 0,
        onList: null,
        openLoans: [],
        pendingApplications: [],
        features: { values: {}, coreBanking: false, history: emptyHistory },
        scoringModel: [],
        bankChecking: false,
      });
    }
    const numbers = facts.eligibilityListId ? await this.identity.phoneNumbers(borrower) : [];
    const [writtenOffLoans, onList, openLoans, pendingApplications, features, scoringModel, bankChecking] =
      await Promise.all([
      refuseAfterWriteOff ? this.queries.writtenOffLoans(borrower.id) : Promise.resolve(0),
      facts.eligibilityListId ? this.lists.isOnList(facts.eligibilityListId, numbers) : Promise.resolve(null),
      this.queries.openLoans(borrower.id),
      this.queries.pendingApplications(borrower.id, options.excludeApplicationId),
      this.features(borrower, facts.providerId),
      facts.requiresScoring ? this.scoringModel(facts.providerId) : Promise.resolve([]),
      facts.requiresScoring ? this.banking.profileChecking(borrower.id) : Promise.resolve(false),
    ]);
    return decideEligibility({
      product: facts,
      settings: { applicationsEnabled, disbursementsEnabled, refuseAfterWriteOff, maxOpenLoans },
      borrower,
      writtenOffLoans,
      onList,
      openLoans,
      pendingApplications,
      features,
      scoringModel,
      bankChecking,
    });
  }
}

const emptyHistory = {
  disbursedLoans: 0,
  paidOffLoans: 0,
  onTimeLoans: 0,
  earlyLoans: 0,
  lateLoans: 0,
  writtenOffLoans: 0,
  openLoans: 0,
  worstDaysPastDue: 0,
};
