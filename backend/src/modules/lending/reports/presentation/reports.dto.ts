import { z } from 'zod';
import { exportFormat } from '#modules/lending/kernel/presentation/lending-file.dto.js';
import { apiSchema } from '#core/presentation/openapi/api-schema.js';
import { isNbeClass, NBE_CLASSES, type NbeClass } from '#modules/lending/domain/report-helpers.js';
import { dayRange, LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';

/** Report shapes. Money is in minor units; dates are ISO days. */

const Money = z.int();

const AllocationSchema = z.object({
  amount: Money,
  principal: Money,
  interest: Money,
  fee: Money,
  penalty: Money,
  tax: Money,
  excess: Money,
});

export const PortfolioRowSchema = z.object({
  providerId: z.string(),
  providerName: z.string(),
  activeLoans: z.int(),
  principal: Money,
  interest: Money,
  fee: Money,
  penalty: Money,
  tax: Money,
  totalOutstanding: Money,
  overduePrincipal: Money,
  par1: Money,
  par30: Money,
  par90: Money,
  nplBorrowers: z.int(),
  /** The provider's fund; null for staff of some branches. */
  cash: Money.nullable(),
  reserved: Money.nullable(),
  accruedThrough: z.string().nullable(),
});
export const PortfolioRowDto = apiSchema('LendingPortfolioRow', PortfolioRowSchema);

const CellSchema = z.object({ loans: z.int(), principal: Money, outstanding: Money });
const ClassesSchema = z.object(
  Object.fromEntries(NBE_CLASSES.map((c) => [c.key, CellSchema])) as Record<NbeClass, typeof CellSchema>,
);
const ClassificationTotalSchema = z.object({ classes: ClassesSchema, total: CellSchema });
const ClassificationRowSchema = ClassificationTotalSchema.extend({ providerId: z.string(), providerName: z.string() });

export const OverviewDto = apiSchema(
  'LendingReportOverview',
  z.object({
    disbursed: z.object({ amount: Money, loans: z.int(), borrowers: z.int() }),
    collected: AllocationSchema.extend({ receipts: z.int() }),
    granularity: z.enum(['day', 'month']),
    trend: z.array(z.object({ period: z.string(), disbursed: Money, collected: Money })),
    portfolio: z.array(PortfolioRowSchema),
    classification: ClassificationTotalSchema,
  }),
);

export const BorrowerAgingRowSchema = z.object({
  borrowerId: z.string(),
  borrowerName: z.string().nullable(),
  phoneNumber: z.string(),
  providers: z.array(z.string()),
  loanNumbers: z.array(z.string()),
  worstLoanId: z.string(),
  accounts: z.array(z.string()),
  daysPastDue: z.int(),
  classification: z.string(),
  principal: Money,
  interest: Money,
  fee: Money,
  penalty: Money,
  tax: Money,
  overduePrincipal: Money,
  totalOutstanding: Money,
});
export const BorrowerAgingRowDto = apiSchema('LendingBorrowerAgingRow', BorrowerAgingRowSchema);

export const AgingDto = apiSchema(
  'LendingReportAging',
  z.object({
    classification: z.array(ClassificationRowSchema),
    total: ClassificationTotalSchema,
    buckets: z.array(z.object({ bucket: z.string(), loans: z.int(), principal: Money, totalOutstanding: Money })),
  }),
);

const CollectionsRowSchema = AllocationSchema.extend({ date: z.string(), receipts: z.int() });
export const CollectionsDto = apiSchema(
  'LendingReportCollections',
  z.object({
    rows: z.array(CollectionsRowSchema),
    total: CollectionsRowSchema,
    byChannel: z.record(z.string(), z.object({ receipts: z.int(), amount: Money })),
  }),
);

export const IncomeRowDto = apiSchema(
  'LendingIncomeRow',
  z.object({
    providerId: z.string(),
    providerName: z.string(),
    interestEarned: Money,
    feeEarned: Money,
    penaltyEarned: Money,
    writeOffs: Money,
    netIncome: Money,
    interestCollected: Money,
    feeCollected: Money,
    penaltyCollected: Money,
    taxCharged: Money,
    taxCollected: Money,
  }),
);

export const DisbursementReportRowDto = apiSchema(
  'LendingDisbursementReportRow',
  z.object({
    id: z.string(),
    loanId: z.string(),
    requestedAt: z.string(),
    completedAt: z.string().nullable(),
    loanNumber: z.string(),
    provider: z.string(),
    product: z.string(),
    borrowerPhone: z.string(),
    borrowerName: z.string().nullable(),
    account: z.string(),
    amount: Money,
    status: z.string(),
    loanStatus: z.string(),
    cbsReference: z.string().nullable(),
    httpStatus: z.int().nullable(),
    error: z.string().nullable(),
  }),
);

export const FundUtilizationRowDto = apiSchema(
  'LendingFundUtilizationRow',
  z.object({
    providerId: z.string(),
    providerName: z.string(),
    capital: Money,
    cash: Money,
    reserved: Money,
    available: Money,
    principalOutstanding: Money,
    utilization: z.number().nullable(),
    disbursed: Money,
    principalRecovered: Money,
  }),
);

export const RegulatoryRowSchema = z.object({
  loanId: z.string(),
  loanNumber: z.string(),
  status: z.string(),
  provider: z.string(),
  product: z.string(),
  firstName: z.string(),
  middleName: z.string(),
  lastName: z.string(),
  phoneNumber: z.string(),
  account: z.string(),
  region: z.string(),
  city: z.string(),
  occupation: z.string(),
  monthlyIncome: z.number().nullable(),
  documents: z.record(z.string(), z.string()),
  applicationAmount: Money,
  approvedAmount: Money,
  disbursementDate: z.string(),
  maturityDate: z.string().nullable(),
  durationDays: z.int().nullable(),
  repaymentFrequency: z.string(),
  interestRate: z.string(),
  serviceCharge: z.string(),
  outstanding: Money,
  daysPastDue: z.int(),
  classification: z.string(),
  settlementDate: z.string().nullable(),
  loanCycle: z.int(),
  creditScore: z.number().nullable(),
});
export const RegulatoryDto = apiSchema(
  'LendingRegulatoryRegister',
  z.object({
    documentTypes: z.array(z.object({ id: z.string(), name: z.string() })),
    rows: z.array(RegulatoryRowSchema),
    total: z.int(),
    page: z.int(),
    pageSize: z.int(),
  }),
);

export const ProductPerformanceRowSchema = z.object({
  productId: z.string(),
  productName: z.string(),
  providerName: z.string(),
  status: z.string(),
  activeLoans: z.int(),
  principalOutstanding: Money,
  pastDueLoans: z.int(),
  par30: Money,
  disbursedLoans: z.int(),
  disbursedAmount: Money,
  paidOffLoans: z.int(),
  writtenOffLoans: z.int(),
});
export const ProductPerformanceRowDto = apiSchema('LendingProductPerformanceRow', ProductPerformanceRowSchema);

export const ReportProviderDto = apiSchema('LendingReportProvider', z.object({ id: z.string(), name: z.string() }));

export const DashboardDto = apiSchema(
  'LendingDashboard',
  z.object({
    businessDate: z.string(),
    monthStart: z.string(),
    providerId: z.string().nullable(),
    providers: z.array(z.object({ id: z.string(), name: z.string() })),
    devSwitches: z.array(z.string()),
    attention: z.array(z.object({ kind: z.string(), count: z.int(), href: z.string() })),
    canSeeAccounting: z.boolean(),
    canSeeReports: z.boolean(),
    totals: z.object({
      loans: z.int(),
      principal: Money,
      interest: Money,
      fee: Money,
      penalty: Money,
      tax: Money,
      outstanding: Money,
      overduePrincipal: Money,
      par30: Money,
      par1: Money,
      npl: z.int(),
      available: Money.nullable(),
    }),
    portfolio: z.array(PortfolioRowSchema),
    movement: z.object({
      today: z.object({ disbursed: Money, collected: Money }),
      month: z.object({ disbursed: Money, collected: AllocationSchema }),
      chart: z.array(z.object({ date: z.string(), disbursed: Money, collected: Money })),
    }),
    lentToDate: z.object({ amount: Money, loans: z.int() }),
    borrowersServed: z.int(),
    /** From the providers' accounts; null for staff of some branches. */
    fund: z
      .object({
        ledgerBalanced: z.boolean(),
        capital: Money,
        taxPayable: Money,
        taxCollectedUnremitted: Money,
      })
      .nullable(),
    statuses: z.array(z.object({ key: z.string(), label: z.string(), loans: z.int() })),
    products: z.array(ProductPerformanceRowSchema),
  }),
);

// ── Queries ─────────────────────────────────────────────────────────────────

const providerId = LendingId.optional();
const classParam = z
  .string()
  .optional()
  .transform((v) => (isNbeClass(v) ? v : null));
const search = z
  .string()
  .max(100)
  .optional()
  .transform((v) => v?.trim() || null);

export const ScopeQuery = z.object({ providerId });
export const RangeQuery = z.object({ providerId }).and(dayRange(30));
export const AgingQuery = z.object({ providerId, class: classParam, q: search });
export const BorrowerAgingQuery = AgingQuery.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export const RegulatoryQuery = z
  .object({
    providerId,
    q: search,
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .and(dayRange(30));

export const REPORTS = [
  'portfolio',
  'aging',
  'collections',
  'income',
  'disbursements',
  'classification',
  'borrower-aging',
  'fund-utilization',
  'regulatory',
  'receipts',
  'loans',
] as const;

export const ExportQuery = z
  .object({ report: z.enum(REPORTS), format: exportFormat, providerId, class: classParam, q: search })
  .and(dayRange(30));
