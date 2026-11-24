import type { FieldIssue } from '#core/domain/errors/app-error.js';
import { formatMoney, parseUserAmount, type Cents } from './money.js';
import { checkInt, checkOneOf, Issues, textOf } from './validation.js';

/**
 * Rule-based credit scoring.
 *
 * A provider picks parameters from the fields it can score on ("Net monthly
 * income", weight 30 — see `scoring-fields.ts`), each with rules that award
 * points when the borrower's value satisfies a condition. A parameter
 * contributes the best score among its matching rules, capped at its weight,
 * and the total picks a loan-amount tier.
 *
 * Field names are matched ignoring case, spaces and punctuation. The previous
 * implementation camel-cased both sides with a regex, so a column uploaded as
 * "Monthly_Income" and a rule written against "monthly income" silently never
 * matched and the borrower scored zero.
 */

export const SCORING_OPERATORS = ['>', '<', '>=', '<=', '==', '!=', 'between', 'in'] as const;
export type ScoringOperator = (typeof SCORING_OPERATORS)[number];

export function normalizeFieldName(name: string): string {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const text = value.trim().replace(/,/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
    const n = Number(text);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseRange(value: string): [number, number] | null {
  const parts = value.includes('..') ? value.split('..') : value.split(',');
  if (parts.length !== 2) return null;
  const min = asNumber(parts[0]);
  const max = asNumber(parts[1]);
  if (min === null || max === null || min > max) return null;
  return [min, max];
}

/** Whether a rule's own value is well-formed for its operator. Used when saving rules. */
export function ruleValueError(operator: ScoringOperator, value: string): string | null {
  const text = String(value ?? '').trim();
  if (!text) return 'Enter a value.';
  if (operator === 'between') {
    return parseRange(text) ? null : 'Use "min,max" with min not above max, e.g. 5000,20000.';
  }
  if (operator === 'in') {
    return text.split(',').some((v) => v.trim())
      ? null
      : 'List one or more values separated by commas.';
  }
  if (['>', '<', '>=', '<='].includes(operator) && asNumber(text) === null) {
    return 'This comparison needs a number.';
  }
  return null;
}

export function evaluateRule(
  input: unknown,
  operator: ScoringOperator,
  ruleValue: string,
): boolean {
  if (input === null || input === undefined || (typeof input === 'string' && input.trim() === '')) {
    return false;
  }
  const inputNumber = asNumber(input);
  const inputText = textOf(input).trim().toLowerCase();
  const value = String(ruleValue ?? '').trim();

  switch (operator) {
    case '>':
    case '<':
    case '>=':
    case '<=': {
      const target = asNumber(value);
      if (inputNumber === null || target === null) return false;
      if (operator === '>') return inputNumber > target;
      if (operator === '<') return inputNumber < target;
      if (operator === '>=') return inputNumber >= target;
      return inputNumber <= target;
    }
    case 'between': {
      const range = parseRange(value);
      return (
        range !== null && inputNumber !== null && inputNumber >= range[0] && inputNumber <= range[1]
      );
    }
    case 'in': {
      const options = value
        .split(',')
        .map((v) => v.trim().toLowerCase())
        .filter(Boolean);
      return options.some((option) => {
        const optionNumber = asNumber(option);
        return optionNumber !== null && inputNumber !== null
          ? optionNumber === inputNumber
          : option === inputText;
      });
    }
    case '==':
    case '!=': {
      const target = asNumber(value);
      const equal =
        target !== null && inputNumber !== null
          ? target === inputNumber
          : value.toLowerCase() === inputText;
      return operator === '==' ? equal : !equal;
    }
    default:
      return false;
  }
}

export interface ScoringRuleInput {
  operator: ScoringOperator;
  value: string;
  score: number;
}

/**
 * A parameter is one field, chosen from the provider's field list, with the
 * rules that award points for its value. Every rule scores the parameter's
 * field; `name` is the field's label, for the score breakdown. Whether the
 * field exists is checked against the provider's list by the caller
 * (`modelFieldIssues`), since that list depends on the provider's data sets.
 */
export interface ScoringParameterDraft {
  field: string;
  name?: string;
  weight: number;
  rules: ScoringRuleInput[];
}

export interface ScoringParameterDefinition {
  field: string;
  name: string;
  weight: number;
  rules: Array<ScoringRuleInput & { field: string }>;
}

function ruleIssues(rule: ScoringRuleInput, weight: number): FieldIssue[] {
  const issues = new Issues();
  if (!checkOneOf(issues, 'operator', rule.operator, SCORING_OPERATORS)) return issues.list;
  const value = typeof rule.value === 'string' ? rule.value.trim() : '';
  if (value.length > 500) issues.add('value', 'Use at most 500 characters.');
  const error = ruleValueError(rule.operator, value);
  if (error) issues.add('value', error);
  if (!Number.isInteger(rule.score) || rule.score < 0) {
    issues.add('score', 'Points cannot be negative.');
  } else if (rule.score > 1000) {
    issues.add('score', 'Use at most 1000 points.');
  } else if (rule.score > weight) {
    issues.add('score', `Points cannot exceed the parameter weight (${weight}).`);
  }
  return issues.list;
}

/** Everything wrong with a scoring model (fields are checked by `modelFieldIssues`). */
export function scoringModelIssues(parameters: readonly ScoringParameterDraft[]): FieldIssue[] {
  const issues = new Issues();
  if (parameters.length > 50) issues.add([], 'At most 50 parameters.');
  const seen = new Set<string>();
  parameters.forEach((parameter, index) => {
    const field = typeof parameter.field === 'string' ? parameter.field.trim() : '';
    if (!field) issues.add([index, 'field'], 'Choose a parameter.');
    else if (field.length > 100) issues.add([index, 'field'], 'Use at most 100 characters.');
    if ((parameter.name ?? '').length > 100) issues.add([index, 'name'], 'Use at most 100 characters.');
    if (!Number.isInteger(parameter.weight) || parameter.weight < 1) {
      issues.add([index, 'weight'], 'Weight must be at least 1.');
    } else if (parameter.weight > 1000) {
      issues.add([index, 'weight'], 'Use at most 1000.');
    }
    if (!parameter.rules.length) issues.add([index, 'rules'], 'Add at least one rule.');
    if (parameter.rules.length > 50) issues.add([index, 'rules'], 'At most 50 rules.');
    parameter.rules.forEach((rule, r) =>
      issues.addAll([index, 'rules', r], ruleIssues(rule, parameter.weight)),
    );
    // Two parameters on one field would score it twice.
    const key = normalizeFieldName(field);
    if (field && seen.has(key)) {
      issues.add([index, 'field'], `${parameter.name || field} is already scored by another parameter.`);
    }
    seen.add(key);
  });
  return issues.list;
}

/** A validated model in its stored form: every rule names the parameter's field. */
export function normalizeScoringModel(
  parameters: readonly ScoringParameterDraft[],
): ScoringParameterDefinition[] {
  return parameters.map((p) => {
    const field = p.field.trim();
    return {
      field,
      name: p.name?.trim() || field,
      weight: p.weight,
      rules: p.rules.map((rule) => ({
        field,
        operator: rule.operator,
        value: rule.value.trim(),
        score: rule.score,
      })),
    };
  });
}

/** What scoring needs: stored models, and models on screen, both fit. */
export interface ScoringParameterInput {
  name: string;
  weight: number;
  rules: { field: string; operator: ScoringOperator; value: string; score: number }[];
}

export interface ScoreBreakdown {
  parameter: string;
  weight: number;
  points: number;
  matchedRule: string | null;
}

export function scoreBorrower(
  parameters: ScoringParameterInput[],
  features: Record<string, unknown>,
): { total: number; maxPossible: number; breakdown: ScoreBreakdown[] } {
  const normalized = new Map<string, unknown>();
  for (const [key, value] of Object.entries(features))
    normalized.set(normalizeFieldName(key), value);

  let total = 0;
  let maxPossible = 0;
  const breakdown: ScoreBreakdown[] = [];

  for (const parameter of parameters) {
    let best = 0;
    let matchedRule: string | null = null;
    for (const rule of parameter.rules) {
      const input = normalized.get(normalizeFieldName(rule.field));
      if (evaluateRule(input, rule.operator, rule.value) && rule.score > best) {
        best = rule.score;
        matchedRule = `${rule.field} ${rule.operator} ${rule.value}`;
      }
    }
    const points = Math.min(best, parameter.weight);
    total += points;
    maxPossible += parameter.weight;
    breakdown.push({ parameter: parameter.name, weight: parameter.weight, points, matchedRule });
  }

  return { total, maxPossible, breakdown };
}

// ----------------------------------------
// Loan amount tiers and loan cycles
// ----------------------------------------

export interface AmountTier {
  minScore: number;
  maxScore: number;
  /** Decimal text with at most two places. */
  maxAmount: string;
}

/** Everything wrong with a tier table, the product maximum aside (`tierAmountIssues`). */
export function tierIssues(tiers: readonly AmountTier[]): FieldIssue[] {
  const issues = new Issues();
  if (tiers.length > 50) issues.add([], 'At most 50 tiers.');
  tiers.forEach((tier, index) => {
    checkInt(issues, [index, 'minScore'], tier.minScore, 0, Number.MAX_SAFE_INTEGER, 'Use a whole score of 0 or more.');
    checkInt(issues, [index, 'maxScore'], tier.maxScore, 0, Number.MAX_SAFE_INTEGER, 'Use a whole score of 0 or more.');
    const amount = String(tier.maxAmount ?? '').trim();
    if (!/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
      issues.add([index, 'maxAmount'], 'Enter a positive amount.');
    }
    if (tier.maxScore < tier.minScore) {
      issues.add([index, 'maxScore'], 'The upper score is below the lower score.');
    }
  });
  const sorted = tiers.map((t, i) => ({ ...t, i })).sort((a, b) => a.minScore - b.minScore);
  for (let k = 1; k < sorted.length; k += 1) {
    if (sorted[k]!.minScore <= sorted[k - 1]!.maxScore) {
      issues.add(
        [sorted[k]!.i, 'minScore'],
        `Overlaps the ${sorted[k - 1]!.minScore}–${sorted[k - 1]!.maxScore} tier; a score must pick exactly one tier.`,
      );
    }
  }
  return issues.list;
}

/**
 * Loan cycles: how much of their tier amount a borrower may take, from how
 * many loans they have repaid (the cycle, across) and their score (the grade,
 * down). A grade-A borrower on their first loan might get 50% of their tier,
 * a grade-C one 20%, and both reach 100% after a few loans repaid on time.
 *
 * Only repaid loans move a borrower up. There is no "total loans" or "late
 * loans" measure: either would reward borrowing, or repaying late, with a
 * bigger limit. With `lateSetsBack`, each loan repaid late takes one step back.
 *
 * Cycles are written as the loan count each one starts at, and grades as the
 * score each one starts at, both required to start at 0 — so every borrower
 * falls in exactly one cell. There are no ranges to leave gaps between.
 */
/**
 * Tiers offering more than the product lends. Kept out of `tiersSchema`
 * because it needs the product: checked in the editor as tiers are typed, when
 * the change is requested, and again when it is approved — the product's
 * maximum may have been lowered in between.
 */
export function tierAmountIssues(
  tiers: ReadonlyArray<{ maxAmount: unknown }>,
  productMax: Cents,
): { path: (string | number)[]; message: string }[] {
  return tiers.flatMap((tier, index) => {
    const amount = parseUserAmount(tier.maxAmount);
    // An unreadable amount is `tiersSchema`'s to report.
    return amount !== null && amount > productMax
      ? [
          {
            path: [index, 'maxAmount'],
            message: `Above the product maximum of ${formatMoney(productMax, '')}.`,
          },
        ]
      : [];
  });
}

export const LOAN_CYCLE_METRICS = ['PAID_OFF_LOANS', 'ON_TIME_LOANS', 'EARLY_LOANS'] as const;
export type LoanCycleMetric = (typeof LOAN_CYCLE_METRICS)[number];

export const LOAN_CYCLE_METRIC_LABELS: Record<LoanCycleMetric, string> = {
  PAID_OFF_LOANS: 'Loans repaid in full',
  ON_TIME_LOANS: 'Loans repaid on time or early',
  EARLY_LOANS: 'Loans repaid early',
};

export interface LoanCycleGrade {
  label: string;
  minScore: number;
  percents: number[];
}

export interface LoanCycleConfig {
  enabled: boolean;
  metric: LoanCycleMetric;
  lateSetsBack: boolean;
  /** Loan count each cycle starts at. */
  cycles: number[];
  grades: LoanCycleGrade[];
}

/** Before cycles had grades, a product had one row of `steps`. Read as a single grade covering every score. */
export function upgradeLegacyCycle(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || !('steps' in raw) || 'cycles' in raw) return raw;
  const { steps, ...rest } = raw;
  if (!Array.isArray(steps)) return raw;
  type Step = { minCount?: unknown; percent?: unknown } | null;
  const sorted = (steps as Step[]).slice().sort((a, b) => Number(a?.minCount) - Number(b?.minCount));
  return {
    ...rest,
    cycles: sorted.map((step) => step?.minCount),
    grades: [{ label: 'All scores', minScore: 0, percents: sorted.map((step) => step?.percent) }],
  };
}

/** The rules every stored table satisfies (a table approved under them stays readable). */
export function loanCycleShapeIssues(config: LoanCycleConfig): FieldIssue[] {
  const issues = new Issues();
  if (typeof config.enabled !== 'boolean') issues.add('enabled', 'Choose on or off.');
  checkOneOf(issues, 'metric', config.metric, LOAN_CYCLE_METRICS);
  if (typeof config.lateSetsBack !== 'boolean') issues.add('lateSetsBack', 'Choose on or off.');
  const cycles = Array.isArray(config.cycles) ? config.cycles : [];
  const grades = Array.isArray(config.grades) ? config.grades : [];
  if (cycles.length < 1) issues.add('cycles', 'Add at least one cycle.');
  if (cycles.length > 10) issues.add('cycles', 'At most 10 cycles.');
  cycles.forEach((start, i) => checkInt(issues, ['cycles', i], start, 0, 1000));
  if (grades.length < 1) issues.add('grades', 'Add at least one grade.');
  if (grades.length > 10) issues.add('grades', 'At most 10 grades.');
  grades.forEach((grade, g) => {
    const label = typeof grade?.label === 'string' ? grade.label.trim() : '';
    if (!label) issues.add(['grades', g, 'label'], 'Name the grade.');
    else if (label.length > 20) issues.add(['grades', g, 'label'], 'Use at most 20 characters.');
    checkInt(issues, ['grades', g, 'minScore'], grade?.minScore, 0, 100_000);
    (Array.isArray(grade?.percents) ? grade.percents : []).forEach((percent, c) => {
      if (!Number.isInteger(percent)) issues.add(['grades', g, 'percents', c], 'Use whole percentages.');
      else if (percent < 0 || percent > 100) issues.add(['grades', g, 'percents', c], 'Use 0–100.');
    });
  });
  if (!issues.empty) return issues.list;

  if (cycles[0] !== 0) {
    issues.add(['cycles', 0], 'The first cycle is for new borrowers and starts at 0 loans.');
  }
  cycles.forEach((start, i) => {
    if (i > 0 && start <= cycles[i - 1]!) {
      issues.add(['cycles', i], 'Each cycle must start at more loans than the one before.');
    }
  });
  const scores = new Set<number>();
  grades.forEach((grade, g) => {
    if (scores.has(grade.minScore)) {
      issues.add(['grades', g, 'minScore'], 'Two grades start at the same score.');
    }
    scores.add(grade.minScore);
    if (grade.percents.length !== cycles.length) {
      issues.add(['grades', g, 'percents'], `Grade ${grade.label} needs a percentage for every cycle.`);
    }
  });
  if (!scores.has(0)) {
    issues.add('grades', 'One grade must start at score 0, so every borrower has a grade.');
  }
  return issues.list;
}

/** Saving a cycle table: the stored-shape rules, plus the ones that catch a typo. */
export function loanCycleIssues(config: LoanCycleConfig): FieldIssue[] {
  const shape = loanCycleShapeIssues(config);
  if (shape.length) return shape;
  const issues = new Issues();
  config.grades.forEach((grade, g) => {
    grade.percents.forEach((percent, c) => {
      if (c > 0 && percent < grade.percents[c - 1]!) {
        issues.add(
          ['grades', g, 'percents', c],
          `Grade ${grade.label}: a later cycle cannot give less than an earlier one (${percent}% after ${grade.percents[c - 1]}%).`,
        );
      }
    });
  });
  return issues.list;
}

function asCycleConfig(raw: unknown): LoanCycleConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const bool = (v: unknown, fallback: boolean) =>
    v === undefined ? fallback : v === true || v === 'true' || v === '1' || v === 'on';
  const num = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? Number(v) : v) as number;
  const config: LoanCycleConfig = {
    enabled: bool(r.enabled, false),
    metric: r.metric as LoanCycleMetric,
    lateSetsBack: bool(r.lateSetsBack, false),
    cycles: Array.isArray(r.cycles) ? r.cycles.map(num) : [],
    grades: Array.isArray(r.grades)
      ? (r.grades as Array<Record<string, unknown>>).map((g) => ({
          label: typeof g?.label === 'string' ? g.label.trim() : '',
          minScore: num(g?.minScore),
          percents: Array.isArray(g?.percents) ? g.percents.map(num) : [],
        }))
      : [],
  };
  return loanCycleShapeIssues(config).length ? null : config;
}

/**
 * A stored cycle table, or null when the product has none switched on.
 *
 * Read with the stored-shape rules only: a table saved before a newer
 * save-time rule existed still applies as it was approved.
 */
export function parseLoanCycle(raw: string | null | undefined): LoanCycleConfig | null {
  if (!raw) return null;
  try {
    const parsed = asCycleConfig(upgradeLegacyCycle(JSON.parse(raw)));
    return parsed?.enabled ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * True when a product's stored table is switched on but cannot be read. The
 * product must then refuse rather than lend without the limit it was approved with.
 */
export function loanCycleUnreadable(raw: string | null | undefined): boolean {
  if (!raw || parseLoanCycle(raw)) return false;
  try {
    return Boolean((JSON.parse(raw) as { enabled?: unknown })?.enabled);
  } catch {
    return true;
  }
}

/** "0", "1–2", "3+": the loan counts a cycle covers. */
export function cycleRangeLabel(cycles: number[], index: number): string {
  const start = cycles[index];
  const next = cycles[index + 1];
  if (next === undefined) return index === 0 ? 'any number of' : `${start}+`;
  return next - 1 === start ? String(start) : `${start}–${next - 1}`;
}

export interface CycleHistory {
  paidOffLoans: number;
  onTimeLoans: number;
  earlyLoans: number;
  lateLoans: number;
}

export interface CyclePosition {
  percent: number;
  /** 0-based column. */
  cycle: number;
  grade: string;
  /** The loan count that placed the borrower, after any late-repayment setback. */
  count: number;
  /** For reviewers: "cycle 2 (1–2 loans repaid in full), grade A". */
  description: string;
}

/** Where a borrower sits in the table. A borrower with no score takes the grade that starts at 0. */
export function loanCyclePosition(
  config: LoanCycleConfig,
  history: CycleHistory,
  score: number | null,
): CyclePosition {
  const repaid =
    config.metric === 'EARLY_LOANS'
      ? history.earlyLoans
      : config.metric === 'ON_TIME_LOANS'
        ? history.onTimeLoans
        : history.paidOffLoans;
  const count = config.lateSetsBack ? Math.max(0, repaid - history.lateLoans) : repaid;

  let cycle = 0;
  config.cycles.forEach((start, i) => {
    if (start <= count) cycle = i;
  });

  const grades = [...config.grades].sort((a, b) => b.minScore - a.minScore);
  const grade = grades.find((g) => (score ?? 0) >= g.minScore) ?? grades[grades.length - 1];
  const percent = grade!.percents[Math.min(cycle, grade!.percents.length - 1)] ?? 0;

  return {
    percent,
    cycle,
    grade: grade!.label,
    count,
    description: `cycle ${cycle + 1} (${cycleRangeLabel(config.cycles, cycle)} ${LOAN_CYCLE_METRIC_LABELS[config.metric].toLowerCase()}), grade ${grade!.label}`,
  };
}
