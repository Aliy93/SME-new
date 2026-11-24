import { z } from 'zod';
import type { ApiSchemas } from '@/shared/api';

/**
 * The product form: what a maker fills in, checked here the same way the
 * backend checks it (the backend stays the authority). Amounts and rates are
 * decimal text, as they travel; the rest is typed.
 */

const decimal = (max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+(\.\d{1,6})?$/, 'A non-negative number.')
    .refine((v) => Number(v) <= max, `At most ${max}.`);
const amount = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, 'An amount with at most two decimals.');

export const PENALTY_TYPES = ['FIXED', 'PERCENT_PRINCIPAL', 'PERCENT_BALANCE'] as const;
export const CYCLE_METRICS = ['PAID_OFF_LOANS', 'ON_TIME_LOANS', 'EARLY_LOANS'] as const;

export const productSchema = z
  .object({
    providerId: z.string().min(1, 'Choose the provider.'),
    code: z
      .string()
      .trim()
      .min(2)
      .max(20)
      .regex(/^[A-Z0-9_-]+$/, 'Capital letters, digits, - and _ only.'),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(1000),
    minAmount: amount,
    maxAmount: amount,
    durationDays: z.number().int().min(1).max(3650),
    installmentCount: z.number().int().min(1).max(120),
    serviceFeeType: z.enum(['NONE', 'FIXED', 'PERCENT']),
    serviceFeeValue: decimal(1_000_000),
    interestType: z.enum(['NONE', 'FIXED_DAILY', 'PERCENT_DAILY']),
    interestValue: decimal(1_000_000),
    interestBasis: z.enum(['SIMPLE', 'COMPOUND']),
    accrueInterestAfterMaturity: z.boolean(),
    penaltyRules: z
      .array(
        z.object({
          fromDay: z.number().int().min(1).max(3650),
          toDay: z.number().int().min(1).max(3650).nullable(),
          type: z.enum(PENALTY_TYPES),
          value: decimal(1_000_000),
          frequency: z.enum(['DAILY', 'ONCE']),
        }),
      )
      .max(10),
    allowConcurrentLoans: z.boolean(),
    requiresReview: z.boolean(),
    requiresScoring: z.boolean(),
    documentTypeIds: z.array(z.string()).max(20),
    eligibilityListId: z.string(),
    eligibilityFilter: z
      .array(z.object({ field: z.string().trim().max(100), values: z.string().trim().max(1000) }))
      .max(20),
    cycleEnabled: z.boolean(),
    cycleMetric: z.enum(CYCLE_METRICS),
    cycleLateSetsBack: z.boolean(),
    cycleStarts: z.array(z.number().int().min(0).max(1000)).min(1).max(10),
    cycleGrades: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(40),
          minScore: z.number().int().min(0).max(1000),
          percents: z.array(z.number().int().min(0).max(100)),
        }),
      )
      .min(1)
      .max(10),
  })
  .superRefine((v, ctx) => {
    if (Number(v.minAmount) > Number(v.maxAmount)) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxAmount'],
        message: 'At least the minimum amount.',
      });
    }
    if (v.installmentCount > v.durationDays) {
      ctx.addIssue({
        code: 'custom',
        path: ['installmentCount'],
        message: 'No more installments than days.',
      });
    }
    v.penaltyRules.forEach((rule, i) => {
      if (rule.toDay !== null && rule.toDay < rule.fromDay) {
        ctx.addIssue({
          code: 'custom',
          path: ['penaltyRules', i, 'toDay'],
          message: 'On or after the first day.',
        });
      }
    });
    v.cycleStarts.forEach((start, i) => {
      if (i > 0 && start <= v.cycleStarts[i - 1]!) {
        ctx.addIssue({
          code: 'custom',
          path: ['cycleStarts', i],
          message: 'Each cycle starts after the one before.',
        });
      }
    });
  });

export type ProductFormInput = z.input<typeof productSchema>;
export type ProductFormValues = z.output<typeof productSchema>;

type Product = ApiSchemas['LendingProduct'];

/** The form's starting values: a new product, or the product as it stands. */
export function productDefaults(product: Product | null, providerId = ''): ProductFormInput {
  const cycle = product?.cycleConfig;
  return {
    providerId: product?.providerId ?? providerId,
    code: product?.code ?? '',
    name: product?.name ?? '',
    description: product?.description ?? '',
    minAmount: product?.minAmount ?? '1000',
    maxAmount: product?.maxAmount ?? '50000',
    durationDays: product?.durationDays ?? 30,
    installmentCount: product?.installmentCount ?? 1,
    serviceFeeType:
      (product?.serviceFeeType as ProductFormInput['serviceFeeType'] | undefined) ?? 'PERCENT',
    serviceFeeValue: product?.serviceFeeValue ?? '0',
    interestType:
      (product?.interestType as ProductFormInput['interestType'] | undefined) ?? 'PERCENT_DAILY',
    interestValue: product?.interestValue ?? '0',
    interestBasis:
      (product?.interestBasis as ProductFormInput['interestBasis'] | undefined) ?? 'SIMPLE',
    accrueInterestAfterMaturity: product?.accrueInterestAfterMaturity ?? false,
    penaltyRules: (product?.penaltyRules ?? []).map((r) => ({
      fromDay: r.fromDay,
      toDay: r.toDay,
      type: r.type as (typeof PENALTY_TYPES)[number],
      value: r.value,
      frequency: r.frequency as 'DAILY' | 'ONCE',
    })),
    allowConcurrentLoans: product?.allowConcurrentLoans ?? false,
    requiresReview: product?.requiresReview ?? false,
    requiresScoring: product?.requiresScoring ?? false,
    documentTypeIds: product?.documentTypeIds ?? [],
    eligibilityListId: product?.eligibilityListId ?? '',
    eligibilityFilter: Object.entries(product?.eligibilityFilter ?? {}).map(([field, values]) => ({
      field,
      values,
    })),
    cycleEnabled: cycle?.enabled ?? false,
    cycleMetric: (cycle?.metric as (typeof CYCLE_METRICS)[number] | undefined) ?? 'PAID_OFF_LOANS',
    cycleLateSetsBack: cycle?.lateSetsBack ?? true,
    cycleStarts: cycle?.cycles?.length ? cycle.cycles : [0, 1, 3],
    cycleGrades: cycle?.grades?.length
      ? cycle.grades
      : [{ label: 'All', minScore: 0, percents: [50, 75, 100] }],
  };
}

/** The form's values as the API takes them. */
export function productBody(v: ProductFormValues): Record<string, unknown> {
  const filter = v.eligibilityFilter.filter((f) => f.field);
  return {
    providerId: v.providerId,
    code: v.code,
    name: v.name,
    description: v.description,
    minAmount: v.minAmount,
    maxAmount: v.maxAmount,
    durationDays: v.durationDays,
    installmentCount: v.installmentCount,
    serviceFeeType: v.serviceFeeType,
    serviceFeeValue: v.serviceFeeType === 'NONE' ? '0' : v.serviceFeeValue,
    interestType: v.interestType,
    interestValue: v.interestType === 'NONE' ? '0' : v.interestValue,
    interestBasis: v.interestBasis,
    accrueInterestAfterMaturity: v.accrueInterestAfterMaturity,
    penaltyRules: v.penaltyRules,
    allowConcurrentLoans: v.allowConcurrentLoans,
    requiresReview: v.requiresReview,
    requiresScoring: v.requiresScoring,
    documentTypeIds: v.documentTypeIds,
    eligibilityListId: v.eligibilityListId || null,
    eligibilityFilter: filter.length
      ? Object.fromEntries(filter.map((f) => [f.field, f.values]))
      : null,
    cycleConfig: {
      enabled: v.cycleEnabled,
      metric: v.cycleMetric,
      lateSetsBack: v.cycleLateSetsBack,
      cycles: v.cycleStarts,
      grades: v.cycleGrades.map((g) => ({
        label: g.label,
        minScore: g.minScore,
        percents: v.cycleStarts.map((_, i) => g.percents[i] ?? 100),
      })),
    },
  };
}
