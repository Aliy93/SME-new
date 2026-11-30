import type { FieldIssue } from '#core/domain/errors/app-error.js';
import {
  centsToDecimal,
  RATE_SCALE,
  toCents,
  toRateMicro,
  type Cents,
  type DecimalInput,
} from './money.js';
import { checkInt, checkOneOf, isDecimalText, Issues } from './validation.js';

/**
 * Loan pricing, as agreed at origination.
 *
 * The previous system recomputed every balance from the *current* product row
 * on every read, so editing a product's fee rules silently repriced every loan
 * already on the books — including ones that were already repaid. A loan now
 * carries a snapshot of its terms, taken when it is created and never changed.
 */

export const PENALTY_TYPES = ['FIXED', 'PERCENT_PRINCIPAL', 'PERCENT_BALANCE'] as const;
export type PenaltyType = (typeof PENALTY_TYPES)[number];

export const PENALTY_FREQUENCIES = ['DAILY', 'ONCE'] as const;
export type PenaltyFrequency = (typeof PENALTY_FREQUENCIES)[number];

export const SERVICE_FEE_TYPES = ['NONE', 'FIXED', 'PERCENT'] as const;
export type ServiceFeeType = (typeof SERVICE_FEE_TYPES)[number];

export const INTEREST_TYPES = ['NONE', 'FIXED_DAILY', 'PERCENT_DAILY'] as const;
export type InterestType = (typeof INTEREST_TYPES)[number];

export const INTEREST_BASES = ['SIMPLE', 'COMPOUND'] as const;
export type InterestBasis = (typeof INTEREST_BASES)[number];

export interface PenaltyRule {
  /** First day past due the rule applies to. Day 1 is the day after the due date. */
  fromDay: number;
  /** Last day it applies to, inclusive. Null runs until the loan is settled. */
  toDay: number | null;
  type: PenaltyType;
  /** Amount (FIXED) or percent, as decimal text. */
  value: string;
  frequency: PenaltyFrequency;
}

const DECIMAL_MESSAGE = 'Must be a non-negative number with at most 6 decimals.';

/** What is wrong with one penalty rule, or nothing. */
export function penaltyRuleIssues(rule: PenaltyRule): FieldIssue[] {
  const issues = new Issues();
  checkInt(issues, 'fromDay', rule.fromDay, 1, 3650);
  if (rule.toDay !== null) checkInt(issues, 'toDay', rule.toDay, 1, 3650);
  checkOneOf(issues, 'type', rule.type, PENALTY_TYPES);
  if (!isDecimalText(rule.value)) issues.add('value', DECIMAL_MESSAGE);
  checkOneOf(issues, 'frequency', rule.frequency, PENALTY_FREQUENCIES);
  if (rule.toDay !== null && rule.toDay < rule.fromDay) {
    issues.add('toDay', 'The last day must not be before the first day.');
  }
  return issues.list;
}

function isPenaltyRule(value: unknown): value is PenaltyRule {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  const rule: PenaltyRule = {
    fromDay: r.fromDay as number,
    toDay: (r.toDay ?? null) as number | null,
    type: r.type as PenaltyType,
    value: typeof r.value === 'number' ? String(r.value) : (r.value as string),
    frequency: r.frequency as PenaltyFrequency,
  };
  return penaltyRuleIssues(rule).length === 0;
}

export interface TaxSnapshot {
  name: string;
  ratePercent: string;
  fee: boolean;
  interest: boolean;
  penalty: boolean;
}

export interface LoanTerms {
  version: 1;
  currency: string;
  productCode: string;
  productName: string;
  principal: string;
  durationDays: number;
  installmentCount: number;
  serviceFee: { type: ServiceFeeType; value: string };
  interest: {
    type: InterestType;
    value: string;
    basis: InterestBasis;
    afterMaturity: boolean;
  };
  penaltyRules: PenaltyRule[];
  taxes: TaxSnapshot[];
}

/** Terms with every decimal already converted, so the daily loop does no parsing. */
export interface CompiledTerms {
  principal: Cents;
  durationDays: number;
  installmentCount: number;
  feeFixed: Cents;
  feeRateMicro: number;
  interestType: InterestType;
  interestFixed: Cents;
  interestRateMicro: number;
  compound: boolean;
  afterMaturity: boolean;
  penalties: CompiledPenalty[];
  taxOnFeeMicro: number;
  taxOnInterestMicro: number;
  taxOnPenaltyMicro: number;
}

export interface CompiledPenalty {
  fromDay: number;
  toDay: number;
  type: PenaltyType;
  fixed: Cents;
  rateMicro: number;
  once: boolean;
}

export function compileTerms(terms: LoanTerms): CompiledTerms {
  const sumRates = (pick: (t: TaxSnapshot) => boolean) =>
    terms.taxes.filter(pick).reduce((sum, t) => sum + toRateMicro(t.ratePercent), 0);

  return {
    principal: toCents(terms.principal),
    durationDays: terms.durationDays,
    installmentCount: Math.max(1, terms.installmentCount),
    feeFixed: terms.serviceFee.type === 'FIXED' ? toCents(terms.serviceFee.value) : 0,
    feeRateMicro: terms.serviceFee.type === 'PERCENT' ? toRateMicro(terms.serviceFee.value) : 0,
    interestType: terms.interest.type,
    interestFixed: terms.interest.type === 'FIXED_DAILY' ? toCents(terms.interest.value) : 0,
    interestRateMicro:
      terms.interest.type === 'PERCENT_DAILY' ? toRateMicro(terms.interest.value) : 0,
    compound: terms.interest.basis === 'COMPOUND',
    afterMaturity: terms.interest.afterMaturity,
    penalties: terms.penaltyRules
      .map((rule) => ({
        fromDay: rule.fromDay,
        toDay: rule.toDay ?? Number.POSITIVE_INFINITY,
        type: rule.type,
        fixed: rule.type === 'FIXED' ? toCents(rule.value) : 0,
        rateMicro: rule.type === 'FIXED' ? 0 : toRateMicro(rule.value),
        once: rule.frequency === 'ONCE',
      }))
      .filter((rule) => rule.fixed > 0 || rule.rateMicro > 0),
    taxOnFeeMicro: sumRates((t) => t.fee),
    taxOnInterestMicro: sumRates((t) => t.interest),
    taxOnPenaltyMicro: sumRates((t) => t.penalty),
  };
}

export function parseTerms(raw: string): LoanTerms {
  const parsed = JSON.parse(raw) as LoanTerms;
  if (parsed?.version !== 1) throw new Error('Unsupported loan terms version.');
  return parsed;
}

// ----------------------------------------
// Product pricing validation
// ----------------------------------------

/** 100% a day is already absurd; anything above is a typo, not a product. */
const MAX_DAILY_RATE_MICRO = 100 * RATE_SCALE;
const MAX_FEE_RATE_MICRO = 100 * RATE_SCALE;

/** A product's price and repayment rules, as the product designer sets them. */
export interface ProductPricing {
  minAmount: string;
  maxAmount: string;
  durationDays: number;
  installmentCount: number;
  serviceFeeType: ServiceFeeType;
  serviceFeeValue: string;
  interestType: InterestType;
  interestValue: string;
  interestBasis: InterestBasis;
  accrueInterestAfterMaturity: boolean;
  penaltyRules: PenaltyRule[];
}

/** Everything wrong with a product's pricing (empty when it can be saved). */
export function pricingIssues(p: ProductPricing): FieldIssue[] {
  const issues = new Issues();
  for (const key of ['minAmount', 'maxAmount', 'serviceFeeValue', 'interestValue'] as const) {
    if (!isDecimalText(p[key])) issues.add(key, DECIMAL_MESSAGE);
  }
  checkInt(issues, 'durationDays', p.durationDays, 1, 3650);
  checkInt(issues, 'installmentCount', p.installmentCount, 1, 120);
  checkOneOf(issues, 'serviceFeeType', p.serviceFeeType, SERVICE_FEE_TYPES);
  checkOneOf(issues, 'interestType', p.interestType, INTEREST_TYPES);
  checkOneOf(issues, 'interestBasis', p.interestBasis, INTEREST_BASES);
  if (p.penaltyRules.length > 20) issues.add('penaltyRules', 'At most 20 penalty rules.');
  p.penaltyRules.forEach((rule, index) =>
    issues.addAll(['penaltyRules', index], penaltyRuleIssues(rule)),
  );
  if (!issues.empty) return issues.list;

  const min = toCents(p.minAmount);
  const max = toCents(p.maxAmount);
  if (min <= 0) issues.add('minAmount', 'Minimum amount must be above zero.');
  if (max < min) issues.add('maxAmount', 'Maximum amount must not be below the minimum.');
  if (p.installmentCount > p.durationDays) {
    issues.add('installmentCount', 'There cannot be more installments than days in the term.');
  }
  if (p.serviceFeeType === 'PERCENT' && toRateMicro(p.serviceFeeValue) > MAX_FEE_RATE_MICRO) {
    issues.add('serviceFeeValue', 'A service fee cannot exceed 100% of the principal.');
  }
  if (p.serviceFeeType !== 'NONE' && toRateMicro(p.serviceFeeValue) === 0) {
    issues.add('serviceFeeValue', 'Enter the fee, or set the fee type to none.');
  }
  if (p.interestType === 'PERCENT_DAILY' && toRateMicro(p.interestValue) > MAX_DAILY_RATE_MICRO) {
    issues.add('interestValue', 'A daily rate above 100% is not accepted.');
  }
  if (p.interestType !== 'NONE' && toRateMicro(p.interestValue) === 0) {
    issues.add('interestValue', 'Enter the daily charge, or set the interest type to none.');
  }
  p.penaltyRules.forEach((rule, index) => {
    if (rule.type !== 'FIXED' && toRateMicro(rule.value) > MAX_DAILY_RATE_MICRO) {
      issues.add(['penaltyRules', index, 'value'], 'A penalty rate above 100% is not accepted.');
    }
  });
  // Two daily rules covering the same day would both charge it. That is a
  // legitimate design (a flat fee plus a rate), so it is allowed — but two
  // rules of the *same type* overlapping is almost always a typo in a tier table.
  const rules = p.penaltyRules;
  for (let i = 0; i < rules.length; i += 1) {
    for (let j = i + 1; j < rules.length; j += 1) {
      const a = rules[i]!;
      const b = rules[j]!;
      if (a.type !== b.type || a.frequency !== b.frequency) continue;
      const aEnd = a.toDay ?? Number.POSITIVE_INFINITY;
      const bEnd = b.toDay ?? Number.POSITIVE_INFINITY;
      if (a.fromDay <= bEnd && b.fromDay <= aEnd) {
        issues.add(['penaltyRules', j, 'fromDay'], `Overlaps rule ${i + 1} (same type and frequency).`);
      }
    }
  }
  return issues.list;
}

export interface ProductLike {
  code: string;
  name: string;
  durationDays: number;
  installmentCount: number;
  serviceFeeType: string;
  serviceFeeValue: DecimalInput;
  interestType: string;
  interestValue: DecimalInput;
  interestBasis: string;
  accrueInterestAfterMaturity: boolean;
  /** Parsed rules, or the stored JSON text. */
  penaltyRules: string | PenaltyRule[];
}

export interface TaxRuleLike {
  name: string;
  ratePercent: DecimalInput;
  appliesToFee: boolean;
  appliesToInterest: boolean;
  appliesToPenalty: boolean;
}

/** Stored penalty rules (JSON); unreadable or invalid rules are dropped. */
export function parsePenaltyRules(raw: string | null | undefined): PenaltyRule[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const rules = parsed.map((r: Record<string, unknown>) => ({
      ...r,
      toDay: r.toDay === '' || r.toDay === undefined ? null : r.toDay,
      value: typeof r.value === 'number' ? String(r.value) : r.value,
    }));
    return rules.every(isPenaltyRule) ? rules : [];
  } catch {
    return [];
  }
}

/** The snapshot a new loan is created with. */
export function buildTerms(
  product: ProductLike,
  principal: Cents,
  taxes: TaxRuleLike[],
  currency: string,
): LoanTerms {
  const decimal = (value: DecimalInput) => {
    const micro = toRateMicro(value);
    const whole = Math.floor(micro / RATE_SCALE);
    const fraction = String(micro % RATE_SCALE)
      .padStart(6, '0')
      .replace(/0+$/, '');
    return fraction ? `${whole}.${fraction}` : String(whole);
  };

  return {
    version: 1,
    currency,
    productCode: product.code,
    productName: product.name,
    principal: centsToDecimal(principal),
    durationDays: product.durationDays,
    installmentCount: Math.max(1, product.installmentCount),
    serviceFee: {
      type: (SERVICE_FEE_TYPES as readonly string[]).includes(product.serviceFeeType)
        ? (product.serviceFeeType as ServiceFeeType)
        : 'NONE',
      value: decimal(product.serviceFeeValue),
    },
    interest: {
      type: (INTEREST_TYPES as readonly string[]).includes(product.interestType)
        ? (product.interestType as InterestType)
        : 'NONE',
      value: decimal(product.interestValue),
      basis: product.interestBasis === 'COMPOUND' ? 'COMPOUND' : 'SIMPLE',
      afterMaturity: Boolean(product.accrueInterestAfterMaturity),
    },
    penaltyRules:
      typeof product.penaltyRules === 'string'
        ? parsePenaltyRules(product.penaltyRules)
        : product.penaltyRules,
    taxes: taxes
      .filter((t) => toRateMicro(t.ratePercent) > 0)
      .map((t) => ({
        name: t.name,
        ratePercent: decimal(t.ratePercent),
        fee: t.appliesToFee,
        interest: t.appliesToInterest,
        penalty: t.appliesToPenalty,
      })),
  };
}

/** A value with its object keys sorted, so two equal terms stringify the same way. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/**
 * Whether two sets of terms cost the borrower the same: principal, duration,
 * instalments, fee, interest, penalties and taxes. The product's name and code
 * are labels, not price, and may change in between.
 */
export function sameCost(a: LoanTerms, b: LoanTerms): boolean {
  const priced = ({ productName: _name, productCode: _code, ...rest }: LoanTerms) => JSON.stringify(canonical(rest));
  return priced(a) === priced(b);
}
