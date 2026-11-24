import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { productFormValues } from '#modules/lending/application/catalog.js';
import { listSummaries } from '#modules/lending/application/eligibility-lists.js';
import { productFormDocumentOptions } from '#modules/lending/application/document-type-options.js';
import {
  blankProduct,
  type ProductFormValues,
} from '#modules/lending/domain/product-form-values.js';

/** Data for admin/products/[id]/page.tsx (the server component's data loading). */
export async function load({ params }: { params: Promise<{ id: string }> }) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const { id } = await params;
  const product = await prisma.loanProduct.findUnique({
    where: { id },
    include: {
      provider: { select: { id: true, name: true } },
      tiers: { orderBy: { minScore: 'asc' } },
    },
  });
  if (!product || (user.providerId && product.providerId !== user.providerId)) notFound();
  const values = productFormValues(product);
  const blank = blankProduct(product.providerId);
  const initial: ProductFormValues = {
    providerId: values.providerId,
    code: values.code,
    name: values.name,
    description: values.description,
    minAmount: values.minAmount,
    maxAmount: values.maxAmount,
    durationDays: String(values.durationDays),
    installmentCount: String(values.installmentCount),
    serviceFeeType: values.serviceFeeType,
    serviceFeeValue: values.serviceFeeValue,
    interestType: values.interestType,
    interestValue: values.interestValue,
    interestBasis: values.interestBasis,
    accrueInterestAfterMaturity: values.accrueInterestAfterMaturity,
    penaltyRules: values.penaltyRules.map((r) => ({
      fromDay: String(r.fromDay),
      toDay: r.toDay === null ? '' : String(r.toDay),
      type: r.type,
      value: r.value,
      frequency: r.frequency,
    })),
    allowConcurrentLoans: values.allowConcurrentLoans,
    requiresReview: values.requiresReview,
    requiresScoring: values.requiresScoring,
    documentTypeIds: values.documentTypeIds,
    eligibilityFilter: Object.entries(values.eligibilityFilter ?? {}).map(([field, v]) => ({
      field,
      values: v,
    })),
    eligibilityListId: values.eligibilityListId ?? '',
    cycleEnabled: Boolean(values.cycleConfig),
    ...(values.cycleConfig
      ? {
          cycleMetric: values.cycleConfig.metric,
          cycleLateSetsBack: values.cycleConfig.lateSetsBack,
          cycleStarts: values.cycleConfig.cycles.map(String),
          cycleGrades: values.cycleConfig.grades.map((g) => ({
            label: g.label,
            minScore: String(g.minScore),
            percents: g.percents.map(String),
          })),
        }
      : {
          cycleMetric: blank.cycleMetric,
          cycleLateSetsBack: blank.cycleLateSetsBack,
          cycleStarts: blank.cycleStarts,
          cycleGrades: blank.cycleGrades,
        }),
  };
  const canUpdate = hasPermission(user, 'products', 'update');
  const [lists, docOptions] = await Promise.all([
    listSummaries({ providerId: product.providerId }),
    productFormDocumentOptions([product.providerId]),
  ]);
  return { canUpdate, docOptions, initial, lists, product, user, values };
}
