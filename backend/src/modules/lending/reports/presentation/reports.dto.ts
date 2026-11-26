import { z } from 'zod';
import { exportFormat } from '#modules/lending/kernel/presentation/lending-file.dto.js';
import { apiSchema } from '#core/presentation/openapi/api-schema.js';
import { branchCodeOf, type StaffUnit } from '#modules/lending/domain/branches.js';
import { isNbeClass, NBE_CLASSES, type NbeClass } from '#modules/lending/domain/report-helpers.js';
import { dayRange, LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';
import { isLoanStanding, LOAN_STANDINGS } from '../domain/book-figures.js';
import { FACILITY_TYPES } from '../domain/nbe-return.js';
import { isPayoutOutcome, PAYOUT_OUTCOMES } from '../domain/report-rows.js';
import { DISBURSEMENT_SORTS, LOAN_SORTS, REPAYMENT_SORTS } from '../application/ports/report-queries.port.js';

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

const BookFigureSchema = z.object({ amount: Money, principal: Money, loans: z.int() });
/** The book today: outstanding, one day or more past due, and in the non-performing classes (90+). */
const BookSchema = z.object({ outstanding: BookFigureSchema, overdue: BookFigureSchema, npl: BookFigureSchema });
const MovementSchema = {
  disbursed: z.object({ amount: Money, loans: z.int(), borrowers: z.int() }),
  collected: AllocationSchema.extend({ receipts: z.int() }),
};

export const SummaryDto = apiSchema(
  'LendingReportSummary',
  z.object({
    ...MovementSchema,
    book: BookSchema,
    /** Balances are current to this day (the oldest accrual among active loans). */
    accruedThrough: z.string().nullable(),
  }),
);

export const OverviewDto = apiSchema(
  'LendingReportOverview',
  z.object({
    ...MovementSchema,
    granularity: z.enum(['day', 'month']),
    trend: z.array(z.object({ period: z.string(), disbursed: Money, collected: Money })),
    book: BookSchema,
    classification: ClassificationTotalSchema,
    accruedThrough: z.string().nullable(),
  }),
);

export const ReportOptionsDto = apiSchema(
  'LendingReportOptions',
  z.object({
    /** Today in the business calendar: the periods count from it. */
    businessDate: z.string(),
    /** The first disbursement in scope ("all time" starts there); null before the first loan. */
    firstDay: z.string().nullable(),
    providers: z.array(z.object({ id: z.string(), name: z.string() })),
    /** Whether the person sees every branch (the income and fund reports have no branches). */
    everyBranch: z.boolean(),
    branches: z.array(
      z.object({ code: z.string(), name: z.string(), district: z.string().nullable(), active: z.boolean() }),
    ),
    districts: z.array(z.object({ code: z.string(), name: z.string() })),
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

const CollectionsTotalSchema = AllocationSchema.extend({ receipts: z.int() });
export const CollectionsDto = apiSchema(
  'LendingReportCollections',
  z.object({
    rows: z.array(
      CollectionsTotalSchema.extend({
        date: z.string(),
        providerId: z.string(),
        providerName: z.string(),
        /** Principal still owed at the end of the day (ledger), and the loans owing it. */
        outstandingPrincipal: Money,
        outstandingLoans: z.int(),
      }),
    ),
    total: CollectionsTotalSchema,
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

const page = { total: z.int(), page: z.int(), pageSize: z.int() };

export const LoanReportDto = apiSchema(
  'LendingLoanReport',
  z.object({
    rows: z.array(
      z.object({
        loanId: z.string(),
        loanNumber: z.string(),
        status: z.string(),
        standing: z.enum(LOAN_STANDINGS).nullable(),
        classification: z.string().nullable(),
        providerId: z.string(),
        provider: z.string(),
        product: z.string(),
        borrowerId: z.string(),
        borrowerName: z.string().nullable(),
        borrowerPhone: z.string(),
        account: z.string(),
        disbursementDate: z.string().nullable(),
        maturityDate: z.string().nullable(),
        principalAmount: Money,
        principal: Money,
        interest: Money,
        fee: Money,
        penalty: Money,
        tax: Money,
        totalOutstanding: Money,
        overpayment: Money,
        daysPastDue: z.int(),
        interestAccrued: Money,
        feeCharged: Money,
        penaltyAccrued: Money,
        principalPaid: Money,
        writtenOff: Money,
        accruedThrough: z.string().nullable(),
      }),
    ),
    totals: z.object({
      loans: z.int(),
      principalAmount: Money,
      principal: Money,
      interest: Money,
      fee: Money,
      penalty: Money,
      tax: Money,
      totalOutstanding: Money,
      credit: Money,
    }),
    ...page,
  }),
);

export const RepaymentReportDto = apiSchema(
  'LendingRepaymentReport',
  z.object({
    rows: z.array(
      AllocationSchema.extend({
        id: z.string(),
        receiptNo: z.string(),
        valueDate: z.string(),
        receivedAt: z.string(),
        loanId: z.string(),
        loanNumber: z.string(),
        loanStatus: z.string(),
        maturityDate: z.string().nullable(),
        provider: z.string(),
        product: z.string(),
        borrowerId: z.string(),
        borrowerPhone: z.string(),
        borrowerName: z.string().nullable(),
        account: z.string(),
        collectionAccount: z.string().nullable(),
        channel: z.string(),
        source: z.string().nullable(),
        externalReference: z.string().nullable(),
        status: z.string(),
        reversedAt: z.string().nullable(),
        reversalReason: z.string().nullable(),
      }),
    ),
    totals: AllocationSchema.extend({
      receipts: z.int(),
      reversed: z.object({ receipts: z.int(), amount: Money }),
    }),
    ...page,
  }),
);

const OutcomeCellSchema = z.object({ loans: z.int(), principal: Money });
export const DisbursementReportDto = apiSchema(
  'LendingDisbursementReport',
  z.object({
    rows: z.array(
      z.object({
        loanId: z.string(),
        loanNumber: z.string(),
        loanStatus: z.string(),
        outcome: z.enum(PAYOUT_OUTCOMES),
        provider: z.string(),
        product: z.string(),
        borrowerId: z.string(),
        borrowerPhone: z.string(),
        borrowerName: z.string().nullable(),
        debitAccount: z.string().nullable(),
        creditAccount: z.string(),
        requestedAt: z.string().nullable(),
        completedAt: z.string().nullable(),
        disbursementDate: z.string().nullable(),
        maturityDate: z.string().nullable(),
        attempts: z.int(),
        status: z.string().nullable(),
        principal: Money,
        /** What core banking confirmed it credited. */
        credited: Money,
        cbsReference: z.string().nullable(),
        httpStatus: z.int().nullable(),
        error: z.string().nullable(),
        returnReference: z.string().nullable(),
        returnedAt: z.string().nullable(),
      }),
    ),
    totals: z.object({
      loans: z.int(),
      principal: Money,
      credited: Money,
      byOutcome: z.object(
        Object.fromEntries(PAYOUT_OUTCOMES.map((o) => [o, OutcomeCellSchema])) as Record<
          (typeof PAYOUT_OUTCOMES)[number],
          typeof OutcomeCellSchema
        >,
      ),
    }),
    ...page,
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
  facility: z.enum(FACILITY_TYPES),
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
    ...page,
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

/**
 * One branch or district to narrow a report to: `BRANCH:ADD01` or
 * `DISTRICT:AA`, as staff units are written. It never widens what the person
 * sees: their own branches still bound it.
 */
const unitParam = z
  .string()
  .max(80)
  .optional()
  .transform((v, ctx): StaffUnit | null => {
    if (!v) return null;
    const [kind, raw] = v.split(':');
    const code = branchCodeOf(raw);
    if ((kind === 'BRANCH' || kind === 'DISTRICT') && code) return { kind, code };
    ctx.addIssue({ code: 'custom', message: 'Choose a branch or district from the list.' });
    return z.NEVER;
  });

/** `field:asc` or `field:desc` among the report's own columns; the report's order when absent; null when it names another. */
export function readSort<F extends string>(
  value: string | null | undefined,
  fields: readonly F[],
  fallback: { field: F; dir: 'asc' | 'desc' },
): { field: F; dir: 'asc' | 'desc' } | null {
  if (!value) return fallback;
  const [field, dir = 'asc'] = value.split(':');
  return (fields as readonly string[]).includes(field ?? '') && (dir === 'asc' || dir === 'desc')
    ? { field: field as F, dir }
    : null;
}

function sortParam<F extends string>(fields: readonly F[], fallback: { field: F; dir: 'asc' | 'desc' }) {
  return z
    .string()
    .max(40)
    .optional()
    .transform((v, ctx) => {
      const sort = readSort(v, fields, fallback);
      if (sort) return sort;
      ctx.addIssue({ code: 'custom', message: `Sort by one of ${fields.join(', ')}, as field:asc or field:desc.` });
      return z.NEVER;
    });
}

export const LOAN_ORDER = { field: 'disbursed', dir: 'desc' } as const;
export const REPAYMENT_ORDER = { field: 'date', dir: 'desc' } as const;
export const DISBURSEMENT_ORDER = { field: 'date', dir: 'desc' } as const;

const pageParams = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
};

const standingParam = z
  .string()
  .optional()
  .transform((v) => (isLoanStanding(v) ? v : null));
const outcomeParam = z
  .string()
  .optional()
  .transform((v) => (isPayoutOutcome(v) ? v : null));
const channelParam = z.enum(['SUPERAPP', 'MANUAL', 'TEST']).optional().transform((v) => v ?? null);
const receiptStatusParam = z.enum(['POSTED', 'REVERSED']).optional().transform((v) => v ?? null);

export const ScopeQuery = z.object({ providerId, unit: unitParam });
/** The reports drawn from a provider's accounts, which have no branches, take no branch. */
export const ProviderRangeQuery = z.object({ providerId }).and(dayRange(30));
export const RangeQuery = z.object({ providerId, unit: unitParam }).and(dayRange(30));
export const AgingQuery = z.object({ providerId, unit: unitParam, class: classParam, q: search });
export const BorrowerAgingQuery = AgingQuery.extend(pageParams);
export const RegulatoryQuery = z.object({ providerId, unit: unitParam, q: search, ...pageParams }).and(dayRange(30));
export const LoanReportQuery = z
  .object({
    providerId,
    unit: unitParam,
    q: search,
    standing: standingParam,
    sort: sortParam(LOAN_SORTS, LOAN_ORDER),
    ...pageParams,
  })
  .and(dayRange(30));
export const RepaymentReportQuery = z
  .object({
    providerId,
    unit: unitParam,
    q: search,
    channel: channelParam,
    status: receiptStatusParam,
    sort: sortParam(REPAYMENT_SORTS, REPAYMENT_ORDER),
    ...pageParams,
  })
  .and(dayRange(30));
export const DisbursementReportQuery = z
  .object({
    providerId,
    unit: unitParam,
    q: search,
    outcome: outcomeParam,
    sort: sortParam(DISBURSEMENT_SORTS, DISBURSEMENT_ORDER),
    ...pageParams,
  })
  .and(dayRange(30));
export const OptionsQuery = z.object({ locale: z.string().trim().max(10).optional() });

/** Every report an export can carry, in workbook order. */
export const REPORTS = [
  'summary',
  'loans',
  'disbursements',
  'repayments',
  'collections',
  'fund-utilization',
  'classification',
  'aging',
  'borrower-aging',
  'regulatory',
  'portfolio',
  'income',
  'products',
] as const;
export type ReportKey = (typeof REPORTS)[number];

/** Reports drawn from a provider's accounts: they cover every branch, and cannot be narrowed to one. */
export const EVERY_BRANCH_REPORTS: readonly ReportKey[] = ['income', 'fund-utilization'];

const exportFilters = {
  providerId,
  unit: unitParam,
  q: search,
  class: classParam,
  standing: standingParam,
  outcome: outcomeParam,
  channel: channelParam,
  status: receiptStatusParam,
  sort: z.string().max(40).optional(),
};

export const ExportQuery = z
  .object({ report: z.enum(REPORTS), format: exportFormat, ...exportFilters })
  .and(dayRange(30));

/** Several reports as one workbook, a sheet each; the filters apply to all of them. */
export const WorkbookQuery = z
  .object({
    reports: z
      .string()
      .max(400)
      .transform((v, ctx) => {
        const asked = new Set(v.split(',').map((s) => s.trim()).filter(Boolean));
        const unknown = [...asked].filter((r) => !(REPORTS as readonly string[]).includes(r));
        if (unknown.length || asked.size === 0) {
          ctx.addIssue({ code: 'custom', message: `Choose reports among ${REPORTS.join(', ')}.` });
          return z.NEVER;
        }
        return REPORTS.filter((r) => asked.has(r));
      }),
    providerId,
    unit: unitParam,
    q: search,
  })
  .and(dayRange(30));
