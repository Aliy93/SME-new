import { Inject, Injectable } from '@nestjs/common';
import {
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { ConcurrencyError } from '#core/domain/errors/app-error.js';
import { dayToIso, today } from '#modules/lending/domain/business-date.js';
import { quoteLoan } from '#modules/lending/domain/engine.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { toCents, type Cents } from '#modules/lending/domain/money.js';
import type { AmountTier } from '#modules/lending/domain/scoring.js';
import {
  buildTerms,
  compileTerms,
  type PenaltyRule,
} from '#modules/lending/domain/terms.js';
import { staffActorOf, type LendingActor } from '#modules/lending/kernel/application/actor.js';
import { LendingAuditTrail, staffActor } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  assertProviderAccess,
  assertWholeProvider,
  providerScopeOf,
} from '#modules/lending/kernel/application/staff-scope.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import {
  DOCUMENT_TYPES,
  ELIGIBILITY_LISTS,
  PRODUCTS,
  PROVIDERS,
  SCORING_MODELS,
  TAX_RULES,
  type DocumentTypeRepository,
  type EligibilityListRepository,
  type ProductRepository,
  type ProviderRepository,
  type ScoringModelRepository,
  type TaxRuleRepository,
} from '../domain/catalogue.repositories.js';
import { LoanProduct, type ProductDefinition } from '../domain/product.entity.js';
import type { LoanProvider } from '../domain/provider.entity.js';
import {
  CATALOGUE_QUERIES,
  type CatalogueQueries,
  type ProductFigures,
} from './ports/catalogue-queries.port.js';

export interface ProductListItem {
  product: LoanProduct;
  provider: LoanProvider | null;
  figures: ProductFigures;
}

/** A loan worked out for an amount. Money in minor units, like the rest of the API. */
export interface QuoteView {
  currency: string;
  principal: Cents;
  fee: Cents;
  taxOnFee: Cents;
  interest: Cents;
  taxOnInterest: Cents;
  totalRepayable: Cents;
  disbursementDate: string;
  maturityDate: string;
  /** Each payment as scheduled: its principal, and the amount paid that day with the charges accrued by then. */
  schedule: Array<{ number: number; dueDate: string; principal: Cents; amount: Cents }>;
  penaltyRules: PenaltyRule[];
}

export function describeFee(type: string, value: string): string {
  if (type === 'FIXED') return `${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2 })} one-off`;
  if (type === 'PERCENT') return `${Number(value)}% one-off`;
  return 'None';
}

export function describeInterest(type: string, value: string, basis: string): string {
  if (type === 'FIXED_DAILY') {
    return `${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2 })} per day`;
  }
  if (type === 'PERCENT_DAILY') {
    return `${Number(value)}% per day${basis === 'COMPOUND' ? ', compounding' : ''}`;
  }
  return 'None';
}

/**
 * Products: price, limits, repayment rules and who may take one. A product is
 * created and shaped as a draft without a checker, since no borrower sees a
 * draft; its activation is the maker–checker step, and so is every later
 * change to pricing, rules or tiers. Loans already issued are never affected —
 * each carries its own terms snapshot.
 */
@Injectable()
export class ProductsUseCases {
  constructor(
    @Inject(PRODUCTS) private readonly products: ProductRepository,
    @Inject(PROVIDERS) private readonly providers: ProviderRepository,
    @Inject(DOCUMENT_TYPES) private readonly documentTypes: DocumentTypeRepository,
    @Inject(ELIGIBILITY_LISTS) private readonly lists: EligibilityListRepository,
    @Inject(SCORING_MODELS) private readonly scoring: ScoringModelRepository,
    @Inject(TAX_RULES) private readonly taxes: TaxRuleRepository,
    @Inject(CATALOGUE_QUERIES) private readonly queries: CatalogueQueries,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly settings: LendingSettings,
    private readonly access: StaffAccess,
    private readonly audit: LendingAuditTrail,
  ) {}

  async list(principal: Principal): Promise<ProductListItem[]> {
    const scope = providerScopeOf(principal);
    const [products, providers] = await Promise.all([
      this.products.list(scope ? { providerId: scope } : {}),
      this.providers.list(scope),
    ]);
    const byId = new Map(providers.map((p) => [p.id, p]));
    const branches = await this.access.branchesOf(principal);
    const figures = await this.queries.productFigures(products.map((p) => p.id), branches);
    return products.map((product) => ({
      product,
      provider: byId.get(product.providerId) ?? null,
      figures: figures.get(product.id)!,
    }));
  }

  async get(principal: Principal, id: string): Promise<{ product: LoanProduct; provider: LoanProvider }> {
    const product = await this.find(id);
    assertProviderAccess(principal, product.providerId, 'Product');
    const provider = await this.providers.getById(product.providerId);
    return { product, provider };
  }

  async find(id: string): Promise<LoanProduct> {
    const product = await this.products.findById(id);
    if (!product) throw new ApiError(404, 'Product not found.');
    return product;
  }

  /**
   * A product's customer list and documents must belong to its provider — a
   * product can never make a borrower send another provider's document, or
   * one nobody reviews any more. Checked when requested and when approved.
   */
  async assertReferences(definition: ProductDefinition): Promise<void> {
    if (!(await this.providers.exists(definition.providerId))) {
      throw new ApiError(404, 'Provider not found.');
    }
    if (definition.eligibilityListId) {
      const list = await this.lists.findById(definition.eligibilityListId);
      if (!list || list.providerId !== definition.providerId) {
        throw new ApiError(400, "Choose one of this provider's customer lists.", 'eligibilityListId');
      }
    }
    if (definition.documentTypeIds.length) {
      const types = await this.documentTypes.byIds(definition.documentTypeIds);
      for (const id of definition.documentTypeIds) {
        const type = types.find((t) => t.id === id);
        if (!type || type.scope !== 'PRODUCT' || type.providerId !== definition.providerId) {
          throw new ApiError(400, "Choose documents from this provider's document types.", 'documentTypeIds');
        }
        if (type.status !== 'ACTIVE') {
          throw new ApiError(
            400,
            `${type.name} is no longer in use. Untick it, or reactivate it under Document types.`,
            'documentTypeIds',
          );
        }
      }
    }
  }

  private async assertUnique(product: LoanProduct, exceptId?: string) {
    if (await this.products.findClash(product.providerId, product.code, product.name, exceptId)) {
      throw new ApiError(409, 'This provider already has a product with that code or name.', 'code');
    }
  }

  async draft(principal: Principal, definition: ProductDefinition): Promise<LoanProduct> {
    assertWholeProvider(principal, definition.providerId, 'Provider');
    const product = LoanProduct.create(definition, principal.userId);
    await this.assertReferences(product.definition());
    await this.assertUnique(product);
    return product;
  }

  create(definition: ProductDefinition, actor: LendingActor): Promise<LoanProduct> {
    return this.tx.run(async () => {
      const product = LoanProduct.create(definition, actor.id);
      // Checked again: a list may have been deleted while this waited.
      await this.assertReferences(product.definition());
      await this.assertUnique(product);
      return this.products.save(product);
    });
  }

  /** A new product, saved at once as a draft: no borrower sees it until its activation is approved. */
  async createDraft(principal: Principal, definition: ProductDefinition): Promise<LoanProduct> {
    await this.draft(principal, definition);
    const product = await this.create(definition, staffActorOf(principal));
    await this.audit.record({
      ...staffActor(principal),
      action: 'PRODUCT_DRAFT_CREATED',
      entity: 'LoanProduct',
      entityId: product.id,
      details: { name: product.name, code: product.code, providerId: product.providerId },
    });
    return product;
  }

  /**
   * A draft's pricing and rules, changed at once (the caller checks that no
   * activation request is waiting on it). Refused once the product is live:
   * from then on a change needs a checker.
   */
  reviseDraft(principal: Principal, id: string, version: number | undefined, definition: ProductDefinition) {
    return this.tx.run(async () => {
      const product = await this.ownDraft(principal, id);
      await this.applyChanges(product, version, definition, principal.userId);
      const saved = await this.products.update(product);
      this.audit.recordOnCommit({
        ...staffActor(principal),
        action: 'PRODUCT_DRAFT_CHANGED',
        entity: 'LoanProduct',
        entityId: id,
        details: { name: product.name, code: product.code },
      });
      return saved;
    });
  }

  /** A draft's amount tiers, replaced at once (as for reviseDraft). */
  replaceDraftTiers(principal: Principal, id: string, tiers: readonly AmountTier[]) {
    return this.tx.run(async () => {
      const product = await this.ownDraft(principal, id);
      product.replaceTiers(tiers, principal.userId);
      const saved = await this.products.update(product);
      this.audit.recordOnCommit({
        ...staffActor(principal),
        action: 'PRODUCT_DRAFT_TIERS_CHANGED',
        entity: 'LoanProduct',
        entityId: id,
        details: { tiers: tiers.length },
      });
      return saved;
    });
  }

  /** The product, when the caller may shape it and it is still a draft. */
  private async ownDraft(principal: Principal, id: string): Promise<LoanProduct> {
    const product = await this.find(id);
    assertWholeProvider(principal, product.providerId, 'Product');
    if (product.status !== 'DRAFT') {
      throw new ApiError(409, 'This product is no longer a draft: a change to it needs approval.');
    }
    return product;
  }

  async applyChanges(
    product: LoanProduct,
    version: number | undefined,
    definition: ProductDefinition,
    actorId: string,
  ): Promise<LoanProduct> {
    if (!product.assertVersion(version)) throw new ConcurrencyError('LoanProduct', product.id, version ?? 0);
    product.update(definition, actorId);
    await this.assertReferences(product.definition());
    await this.assertUnique(product, product.id);
    return product;
  }

  update(id: string, version: number | undefined, definition: ProductDefinition, actor: LendingActor) {
    return this.tx.run(async () => {
      const product = await this.find(id);
      await this.applyChanges(product, version, definition, actor.id);
      return this.products.update(product);
    });
  }

  setStatus(id: string, status: 'ACTIVE' | 'INACTIVE', actor: LendingActor) {
    return this.tx.run(async () => {
      const product = await this.find(id);
      product.setStatus(
        status,
        { providerHasScoringModel: await this.scoring.hasModel(product.providerId) },
        actor.id,
      );
      return this.products.update(product);
    });
  }

  /**
   * Refused when requested rather than left for the checker: a scored product
   * without tiers, or whose provider has no scoring model, cannot be activated
   * (`LoanProduct.setStatus`). A draft cannot change while its activation waits;
   * the approval checks again, as the provider's model could change meanwhile.
   */
  async checkStatus(id: string, status: 'ACTIVE' | 'INACTIVE'): Promise<void> {
    const product = await this.find(id);
    product.setStatus(status, { providerHasScoringModel: await this.scoring.hasModel(product.providerId) }, null);
  }

  /** Refused when requested, under the tier at fault, rather than left for the checker. */
  async checkTiers(id: string, tiers: readonly AmountTier[]): Promise<LoanProduct> {
    const product = await this.find(id);
    product.replaceTiers(tiers, null);
    return product;
  }

  replaceTiers(id: string, tiers: readonly AmountTier[], actor: LendingActor) {
    return this.tx.run(async () => {
      const product = await this.find(id);
      const issues = product.tierIssues(tiers);
      if (issues.length) {
        const [issue] = issues;
        throw new ApiError(
          400,
          `Tier ${Number(issue!.field.split('.')[0]) + 1}: ${issue!.message} Reject this request and submit corrected tiers.`,
        );
      }
      product.replaceTiers(tiers, actor.id);
      return this.products.update(product);
    });
  }

  figures(id: string): Promise<ProductFigures> {
    return this.queries.productFigures([id], null).then((m) => m.get(id)!);
  }

  /**
   * The cost of a loan repaid as scheduled, computed with the same terms
   * snapshot and engine a real loan uses — so the calculator can never promise
   * a figure the loan then disagrees with.
   */
  async quote(productId: string, amount: Cents, options: { activeOnly: boolean }): Promise<QuoteView> {
    const product = await this.products.findById(productId);
    if (!product || (options.activeOnly && product.status !== 'ACTIVE')) {
      throw new ApiError(404, 'Product not found.');
    }
    const definition = product.definition();
    if (amount < toCents(definition.minAmount) || amount > toCents(definition.maxAmount)) {
      throw new ApiError(400, 'The amount is outside this product’s limits.', 'amount');
    }
    const [taxes, currency] = await Promise.all([this.taxes.active(), this.settings.currency()]);
    const terms = buildTerms(definition, amount, taxes.map((t) => t.details()), currency);
    const start = today();
    const quote = quoteLoan(compileTerms(terms), start);
    return {
      currency,
      principal: quote.principal,
      fee: quote.fee,
      taxOnFee: quote.taxOnFee,
      interest: quote.interest,
      taxOnInterest: quote.taxOnInterest,
      totalRepayable: quote.totalRepayable,
      disbursementDate: dayToIso(start),
      maturityDate: dayToIso(quote.maturityDay),
      schedule: quote.schedule.map((s) => ({
        number: s.number,
        dueDate: dayToIso(s.dueDay),
        principal: s.principalDue,
        amount: s.amountDue,
      })),
      penaltyRules: terms.penaltyRules,
    };
  }

  async quoteForStaff(principal: Principal, productId: string, amount: Cents) {
    const product = await this.find(productId);
    assertProviderAccess(principal, product.providerId, 'Product');
    return this.quote(productId, amount, { activeOnly: false });
  }
}
