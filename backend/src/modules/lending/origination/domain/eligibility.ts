import type { Cents } from '#modules/lending/domain/money.js';
import {
  loanCyclePosition,
  normalizeFieldName,
  scoreBorrower,
  type AmountTier,
  type LoanCycleConfig,
  type ScoreBreakdown,
  type ScoringParameterInput,
} from '#modules/lending/domain/scoring.js';
import { CORE_BANKING_FIELD_KEYS } from '#modules/lending/domain/scoring-fields.js';
import { toCents } from '#modules/lending/domain/money.js';
import { textOf } from '#modules/lending/domain/validation.js';

/** Messages shown to the borrower (and, prefixed, to reviewers). */
export const NOT_ON_LIST_MESSAGE =
  'This loan is offered to selected customers only, and your number is not on the list.';

export interface LoanHistory {
  disbursedLoans: number;
  paidOffLoans: number;
  onTimeLoans: number;
  earlyLoans: number;
  lateLoans: number;
  writtenOffLoans: number;
  openLoans: number;
  worstDaysPastDue: number;
}

export interface BorrowerFeatures {
  values: Record<string, unknown>;
  /** Core banking has answered for this borrower at least once. */
  coreBanking: boolean;
  history: LoanHistory;
}

/**
 * Everything a scoring rule may refer to: the provider's uploaded data for
 * this borrower, their stored core-banking figures, and their own history on
 * the platform — later sources win a name clash, matching the field list.
 */
export function buildFeatures(
  dataRows: readonly string[],
  bank: Record<string, number | string> | null,
  loans: ReadonlyArray<{ status: string; repaymentBehavior: string | null; maxDaysPastDue: number }>,
): BorrowerFeatures {
  const values: Record<string, unknown> = {};
  for (const row of dataRows) {
    try {
      const data = JSON.parse(row) as Record<string, unknown>;
      for (const [key, value] of Object.entries(data)) values[normalizeFieldName(key)] = value;
    } catch {
      // A malformed row is skipped rather than failing the whole check.
    }
  }
  for (const [key, value] of Object.entries(bank ?? {})) values[normalizeFieldName(key)] = value;

  const disbursed = loans.filter((l) => ['ACTIVE', 'PAID_OFF', 'WRITTEN_OFF'].includes(l.status));
  const history: LoanHistory = {
    disbursedLoans: disbursed.length,
    paidOffLoans: loans.filter((l) => l.status === 'PAID_OFF').length,
    onTimeLoans: loans.filter((l) => l.status === 'PAID_OFF' && l.repaymentBehavior !== 'LATE').length,
    earlyLoans: loans.filter((l) => l.status === 'PAID_OFF' && l.repaymentBehavior === 'EARLY').length,
    lateLoans: loans.filter((l) => l.repaymentBehavior === 'LATE').length,
    writtenOffLoans: loans.filter((l) => l.status === 'WRITTEN_OFF').length,
    openLoans: loans.filter((l) => l.status === 'PENDING_DISBURSEMENT' || l.status === 'ACTIVE').length,
    worstDaysPastDue: disbursed.reduce((max, l) => Math.max(max, l.maxDaysPastDue), 0),
  };
  for (const [key, value] of Object.entries(history)) values[normalizeFieldName(key)] = value;
  return { values, coreBanking: bank !== null, history };
}

export interface EligibilityLimits {
  productMax: Cents;
  tierMax: Cents | null;
  /**
   * The most this borrower is approved for on this product before what they
   * already owe the provider is taken off. `maxAmount` is what is left of it
   * to draw today.
   */
  ceiling: Cents;
  cyclePercent: number | null;
  /** Where the borrower sits in the loan cycle table, for reviewers. */
  cycleStage: string | null;
  outstandingWithProvider: Cents;
}

export interface EligibilityResult {
  eligible: boolean;
  reason: string;
  score: number | null;
  maxScore: number | null;
  breakdown: ScoreBreakdown[];
  minAmount: Cents;
  maxAmount: Cents;
  limits: EligibilityLimits;
}

export interface ProductFacts {
  id: string;
  name: string;
  providerId: string;
  /** Product ACTIVE and its provider ACTIVE. */
  available: boolean;
  minAmount: Cents;
  maxAmount: Cents;
  allowConcurrentLoans: boolean;
  requiresScoring: boolean;
  eligibilityListId: string | null;
  eligibilityFilter: Record<string, string> | null;
  /** Stored cycle table switched on but unreadable: refuse rather than lend unlimited. */
  cycleUnreadable: boolean;
  cycle: LoanCycleConfig | null;
  tiers: readonly AmountTier[];
}

export interface EligibilityFacts {
  product: ProductFacts | null;
  settings: { applicationsEnabled: boolean; refuseAfterWriteOff: boolean; maxOpenLoans: number };
  borrower: { status: string; isNpl: boolean };
  writtenOffLoans: number;
  /** Null when the product has no list. */
  onList: boolean | null;
  openLoans: ReadonlyArray<{
    productId: string;
    providerId: string;
    status: string;
    principalAmount: Cents;
    principalOutstanding: Cents;
    productName: string;
    allowConcurrentLoans: boolean;
  }>;
  pendingApplications: ReadonlyArray<{ productId: string; providerId: string; requestedAmount: Cents }>;
  features: BorrowerFeatures;
  scoringModel: ScoringParameterInput[];
}

function refuse(
  product: ProductFacts | null,
  reason: string,
  extra: Partial<EligibilityResult> = {},
): EligibilityResult {
  return {
    eligible: false,
    reason,
    score: null,
    maxScore: null,
    breakdown: [],
    minAmount: product?.minAmount ?? 0,
    maxAmount: 0,
    limits: {
      productMax: product?.maxAmount ?? 0,
      tierMax: null,
      ceiling: 0,
      cyclePercent: null,
      cycleStage: null,
      outstandingWithProvider: 0,
    },
    ...extra,
  };
}

/**
 * Whether a borrower may borrow from a product, and how much.
 *
 *  - Outstanding exposure is the principal still owed (interest paid never
 *    raises a limit).
 *  - Loans awaiting disbursement and applications awaiting review count.
 *  - An open loan on a product that does not allow concurrent loans blocks
 *    new borrowing too, not only the other way round.
 *
 * Callers that act on the answer evaluate it inside a transaction holding the
 * borrower lock, so two simultaneous applications cannot both pass.
 */
export function decideEligibility(f: EligibilityFacts): EligibilityResult {
  const product = f.product;
  if (!product || !product.available) return refuse(product, 'This loan product is not available.');
  if (!f.settings.applicationsEnabled) {
    return refuse(product, 'New applications are paused at the moment. Please try again later.');
  }
  if (f.borrower.status !== 'ACTIVE') {
    return refuse(product, 'Your account cannot apply for loans. Please contact support.');
  }
  if (f.borrower.isNpl) {
    return refuse(product, 'You have a loan that is seriously overdue. Please repay it before applying again.');
  }
  if (f.settings.refuseAfterWriteOff && f.writtenOffLoans > 0) {
    return refuse(
      product,
      'A previous loan of yours was not repaid, so new loans are not available. Please contact support.',
    );
  }
  // Ahead of the loan-count checks: someone the product is not offered to
  // should hear that, not advice about repaying their other loans first.
  if (product.eligibilityListId && f.onList === false) return refuse(product, NOT_ON_LIST_MESSAGE);

  const maxOpen = f.settings.maxOpenLoans || 3;
  if (f.openLoans.length + f.pendingApplications.length >= maxOpen) {
    return refuse(product, `You can have at most ${maxOpen} open loans and applications at a time.`);
  }
  if (f.openLoans.some((l) => l.productId === product.id)) {
    return refuse(product, `You already have an open ${product.name} loan. Repay it before applying again.`);
  }
  if (f.pendingApplications.some((a) => a.productId === product.id)) {
    return refuse(product, `Your ${product.name} application is still being reviewed.`);
  }
  if (!product.allowConcurrentLoans && (f.openLoans.length > 0 || f.pendingApplications.length > 0)) {
    return refuse(product, `${product.name} cannot be taken alongside another loan. Repay your open loans first.`);
  }
  const exclusive = f.openLoans.find((l) => !l.allowConcurrentLoans);
  if (exclusive) {
    return refuse(product, `Your ${exclusive.productName} loan must be repaid before you take another loan.`);
  }

  if (product.eligibilityFilter) {
    const matches = Object.entries(product.eligibilityFilter).every(([field, allowed]) => {
      const actual = textOf(f.features.values[normalizeFieldName(field)]).trim().toLowerCase();
      return allowed
        .split(',')
        .map((v) => v.trim().toLowerCase())
        .filter(Boolean)
        .includes(actual);
    });
    if (!matches) return refuse(product, 'This loan product is not available for your profile.');
  }

  let cap = product.maxAmount;
  let score: number | null = null;
  let maxScore: number | null = null;
  let breakdown: ScoreBreakdown[] = [];
  let tierMax: Cents | null = null;

  if (product.requiresScoring) {
    if (f.scoringModel.length === 0) return refuse(product, 'This lender is not accepting applications yet.');
    // Scoring without the bank's figures would quietly score those rules zero.
    const needsBank = f.scoringModel.some((p) =>
      p.rules.some((r) => CORE_BANKING_FIELD_KEYS.has(normalizeFieldName(r.field))),
    );
    if (needsBank && !f.features.coreBanking) {
      return refuse(product, 'We could not check your bank records just now. Please try again in a few minutes.');
    }
    const scored = scoreBorrower(f.scoringModel, f.features.values);
    score = scored.total;
    maxScore = scored.maxPossible;
    breakdown = scored.breakdown;
    const tier = product.tiers.find((t) => t.minScore <= scored.total && t.maxScore >= scored.total);
    tierMax = tier ? toCents(tier.maxAmount) : 0;
    if (!tierMax) {
      return refuse(product, 'Your credit score does not qualify for this product yet.', {
        score,
        maxScore,
        breakdown,
        limits: {
          productMax: product.maxAmount,
          tierMax: 0,
          ceiling: 0,
          cyclePercent: null,
          cycleStage: null,
          outstandingWithProvider: 0,
        },
      });
    }
    cap = Math.min(cap, tierMax);
  }

  let percent: number | null = null;
  let cycleStage: string | null = null;
  if (product.cycleUnreadable) return refuse(product, 'This loan product is not available right now.');
  if (product.cycle) {
    const position = loanCyclePosition(product.cycle, f.features.history, score);
    percent = position.percent;
    cycleStage = position.description;
    if (percent === 0) {
      return refuse(product, 'This loan opens up as you repay loans with this lender. Repay on time to unlock it.', {
        score,
        maxScore,
        breakdown,
        limits: {
          productMax: product.maxAmount,
          tierMax,
          ceiling: 0,
          cyclePercent: 0,
          cycleStage,
          outstandingWithProvider: 0,
        },
      });
    }
    cap = Math.floor((cap * percent) / 100);
  }

  const outstandingWithProvider =
    f.openLoans
      .filter((l) => l.providerId === product.providerId)
      .reduce((sum, l) => sum + (l.status === 'ACTIVE' ? l.principalOutstanding : l.principalAmount), 0) +
    f.pendingApplications
      .filter((a) => a.providerId === product.providerId)
      .reduce((sum, a) => sum + a.requestedAmount, 0);

  // Whole currency units: nobody is offered a loan of 4,999.37.
  const ceiling = Math.min(cap, product.maxAmount);
  const available = Math.floor(Math.max(0, ceiling - outstandingWithProvider) / 100) * 100;
  const limits: EligibilityLimits = {
    productMax: product.maxAmount,
    tierMax,
    ceiling,
    cyclePercent: percent,
    cycleStage,
    outstandingWithProvider,
  };
  if (available < product.minAmount) {
    return refuse(
      product,
      outstandingWithProvider > 0
        ? 'You have reached your limit with this lender. Repay your open loans to borrow again.'
        : 'Your current limit is below the minimum amount for this product.',
      { score, maxScore, breakdown, limits },
    );
  }
  return {
    eligible: true,
    reason: 'You are eligible.',
    score,
    maxScore,
    breakdown,
    minAmount: product.minAmount,
    maxAmount: available,
    limits,
  };
}
