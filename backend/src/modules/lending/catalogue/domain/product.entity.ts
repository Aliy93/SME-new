import { BaseEntity, type EntityMetadata } from '#core/domain/base.entity.js';
import type { FieldIssue } from '#core/domain/errors/app-error.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { toCents } from '#modules/lending/domain/money.js';
import {
  loanCycleIssues,
  tierAmountIssues,
  tierIssues,
  type AmountTier,
  type LoanCycleConfig,
} from '#modules/lending/domain/scoring.js';
import { pricingIssues, type ProductPricing } from '#modules/lending/domain/terms.js';
import { Issues } from '#modules/lending/domain/validation.js';

export const PRODUCT_STATUSES = ['DRAFT', 'ACTIVE', 'INACTIVE'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/** What the product designer sets (the form values; an approval's before/after). */
export interface ProductDefinition extends ProductPricing {
  providerId: string;
  code: string;
  name: string;
  description: string;
  allowConcurrentLoans: boolean;
  /** Applications wait for a reviewer instead of disbursing straight away. */
  requiresReview: boolean;
  /** When false the tier table is ignored and the product maximum applies. */
  requiresScoring: boolean;
  /** The provider's document types this product asks for, on top of the bank's. */
  documentTypeIds: string[];
  /** { field: "a,b,c" } matched against provisioned data. */
  eligibilityFilter: Record<string, string> | null;
  /** Saved customer list; when set, only borrowers on it may apply. */
  eligibilityListId: string | null;
  cycleConfig: LoanCycleConfig | null;
}

export interface ProductProps extends ProductDefinition {
  status: ProductStatus;
  tiers: AmountTier[];
  /**
   * Documents typed into the product before the document catalogue existed
   * (legacy JSON); read only to label files uploaded back then.
   */
  legacyRequiredDocuments: string;
  /**
   * The stored cycle table is switched on but cannot be read: the product must
   * refuse rather than lend without the limit it was approved with.
   */
  cycleUnreadable: boolean;
}

const CODE = /^[A-Z0-9_-]{2,20}$/;

/** Everything wrong with a product definition. */
export function productIssues(p: ProductDefinition): FieldIssue[] {
  const issues = new Issues();
  issues.list.push(...pricingIssues(p));
  if (!p.providerId) issues.add('providerId', 'Choose the provider.');
  if (!CODE.test(p.code)) issues.add('code', 'Use 2–20 capital letters, digits, dashes or underscores.');
  const name = p.name.trim();
  if (name.length < 2) issues.add('name', 'Enter the product name.');
  else if (name.length > 100) issues.add('name', 'Use at most 100 characters.');
  if (p.description.length > 2000) issues.add('description', 'Use at most 2000 characters.');
  if (p.documentTypeIds.length > 20) {
    issues.add('documentTypeIds', 'A product can ask for at most 20 documents.');
  }
  for (const [field, values] of Object.entries(p.eligibilityFilter ?? {})) {
    if (!field.trim() || field.length > 100 || !values.trim() || values.length > 500) {
      issues.add('eligibilityFilter', 'Each data condition needs a field and its values.');
      break;
    }
  }
  if (p.cycleConfig) {
    issues.addAll(['cycleConfig'], loanCycleIssues(p.cycleConfig));
    // Grades split borrowers by score; without scoring every borrower would sit in the lowest.
    if (!p.requiresScoring && p.cycleConfig.grades.length > 1) {
      issues.add(
        ['cycleConfig', 'grades'],
        'Grades need credit scoring. Turn on "Use the provider\'s credit score", or keep a single grade.',
      );
    }
  }
  return issues.list;
}

function normalize(p: ProductDefinition): ProductDefinition {
  return {
    ...p,
    code: p.code.trim(),
    name: p.name.trim(),
    description: p.description.trim(),
    documentTypeIds: [...new Set(p.documentTypeIds)],
  };
}

/** A loan product: price, limits, repayment and who may take it. */
export class LoanProduct extends BaseEntity {
  private constructor(
    meta: EntityMetadata,
    private props: ProductProps,
  ) {
    super(meta);
  }

  /** Created as a draft: activation is a separate, approved step. */
  static create(definition: ProductDefinition, actorId: string | null, id?: string): LoanProduct {
    const clean = normalize(definition);
    const issues = new Issues();
    issues.list.push(...productIssues(clean));
    issues.throwIfAny();
    return new LoanProduct(BaseEntity.newMetadata(actorId, id), {
      ...clean,
      status: 'DRAFT',
      tiers: [],
      legacyRequiredDocuments: '[]',
      cycleUnreadable: false,
    });
  }

  static reconstitute(meta: EntityMetadata, props: ProductProps): LoanProduct {
    return new LoanProduct(meta, props);
  }

  /** Prices new loans only: loans already issued keep their own terms snapshot. */
  update(definition: ProductDefinition, actorId: string | null): void {
    if (definition.providerId !== this.props.providerId) {
      throw new ApiError(400, 'A product cannot move to another provider.');
    }
    const clean = normalize(definition);
    const issues = new Issues();
    issues.list.push(...productIssues(clean));
    issues.throwIfAny();
    this.props = { ...this.props, ...clean, cycleUnreadable: false };
    this.touch(actorId);
  }

  /**
   * Activation refuses a scored product that would refuse every borrower: no
   * scoring model at its provider, or no amount tiers.
   */
  setStatus(
    status: 'ACTIVE' | 'INACTIVE',
    context: { providerHasScoringModel: boolean },
    actorId: string | null,
  ): void {
    if (status === 'ACTIVE' && this.props.requiresScoring) {
      if (!context.providerHasScoringModel) {
        throw new ApiError(
          409,
          'The provider has no scoring model yet; the product would refuse every borrower.',
        );
      }
      if (this.props.tiers.length === 0) {
        throw new ApiError(409, 'Add loan amount tiers before activating a product that uses scoring.');
      }
    }
    this.props.status = status;
    this.touch(actorId);
  }

  /** Issues of a tier table for this product (shape and the product maximum). */
  tierIssues(tiers: readonly AmountTier[]): FieldIssue[] {
    const shape = tierIssues(tiers);
    if (shape.length) return shape;
    const issues = new Issues();
    for (const issue of tierAmountIssues(tiers, toCents(this.props.maxAmount))) {
      issues.add(issue.path, issue.message);
    }
    return issues.list;
  }

  replaceTiers(tiers: readonly AmountTier[], actorId: string | null): void {
    const issues = new Issues();
    issues.list.push(...this.tierIssues(tiers));
    issues.throwIfAny();
    this.props.tiers = tiers.map((t) => ({ ...t, maxAmount: t.maxAmount.trim() }));
    this.touch(actorId);
  }

  get providerId() {
    return this.props.providerId;
  }
  get code() {
    return this.props.code;
  }
  get name() {
    return this.props.name;
  }
  get status() {
    return this.props.status;
  }
  get tiers(): readonly AmountTier[] {
    return this.props.tiers;
  }
  get requiresScoring() {
    return this.props.requiresScoring;
  }
  get cycleUnreadable() {
    return this.props.cycleUnreadable;
  }
  get legacyRequiredDocuments() {
    return this.props.legacyRequiredDocuments;
  }

  definition(): ProductDefinition {
    const { status: _s, tiers: _t, legacyRequiredDocuments: _l, cycleUnreadable: _c, ...definition } = this.props;
    return {
      ...definition,
      penaltyRules: definition.penaltyRules.map((r) => ({ ...r })),
      documentTypeIds: [...definition.documentTypeIds],
    };
  }

  snapshot(): Readonly<ProductProps> {
    return { ...this.props, tiers: this.props.tiers.map((t) => ({ ...t })) };
  }
}
