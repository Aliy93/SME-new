import { BaseEntity, type EntityMetadata } from '#core/domain/base.entity.js';
import type { FieldIssue } from '#core/domain/errors/app-error.js';
import { Issues } from '#modules/lending/domain/validation.js';

export interface TaxRuleDetails {
  name: string;
  /** Percent as decimal text, 0–100 with up to six places. */
  ratePercent: string;
  appliesToFee: boolean;
  appliesToInterest: boolean;
  appliesToPenalty: boolean;
  status: 'ACTIVE' | 'INACTIVE';
}

export function taxRuleIssues(t: TaxRuleDetails): FieldIssue[] {
  const issues = new Issues();
  const name = t.name.trim();
  if (name.length < 2) issues.add('name', 'Name the tax.');
  else if (name.length > 60) issues.add('name', 'Use at most 60 characters.');
  const rate = t.ratePercent.trim();
  if (!(/^\d{1,2}(\.\d{1,6})?$/.test(rate) || rate === '100')) {
    issues.add('ratePercent', 'Enter a rate between 0 and 100.');
  }
  if (!t.appliesToFee && !t.appliesToInterest && !t.appliesToPenalty) {
    issues.add('appliesToFee', 'Choose at least one charge the tax applies to.');
  }
  if (t.status !== 'ACTIVE' && t.status !== 'INACTIVE') issues.add('status', 'Choose active or inactive.');
  return issues.list;
}

/** A tax charged on new loans' fees, interest or penalties, across every provider. */
export class TaxRule extends BaseEntity {
  private constructor(
    meta: EntityMetadata,
    private props: TaxRuleDetails,
  ) {
    super(meta);
  }

  static create(details: TaxRuleDetails, actorId: string | null, id?: string): TaxRule {
    const issues = new Issues();
    issues.list.push(...taxRuleIssues(details));
    issues.throwIfAny();
    return new TaxRule(BaseEntity.newMetadata(actorId, id), { ...details, name: details.name.trim() });
  }

  static reconstitute(meta: EntityMetadata, props: TaxRuleDetails): TaxRule {
    return new TaxRule(meta, props);
  }

  update(details: TaxRuleDetails, actorId: string | null): void {
    const issues = new Issues();
    issues.list.push(...taxRuleIssues(details));
    issues.throwIfAny();
    this.props = { ...details, name: details.name.trim() };
    this.touch(actorId);
  }

  get name() {
    return this.props.name;
  }
  get status() {
    return this.props.status;
  }

  details(): TaxRuleDetails {
    return { ...this.props };
  }
}
