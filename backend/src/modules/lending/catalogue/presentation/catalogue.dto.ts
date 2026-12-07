import { z } from 'zod';
import { apiSchema, isoDateTime } from '#core/presentation/openapi/api-schema.js';
import { DATA_COLUMN_TYPES } from '#modules/lending/domain/data-provisioning.js';
import { DOCUMENT_KIND_KEYS } from '#modules/lending/domain/document-kinds.js';
import { LOAN_CYCLE_METRICS, SCORING_OPERATORS } from '#modules/lending/domain/scoring.js';
import {
  INTEREST_BASES,
  INTEREST_TYPES,
  PENALTY_FREQUENCIES,
  PENALTY_TYPES,
  SERVICE_FEE_TYPES,
} from '#modules/lending/domain/terms.js';
import { parseUserAmount } from '#modules/lending/domain/money.js';
import {
  amountText,
  decimalText,
  formBoolean,
  LendingId,
  reference,
} from '#modules/lending/kernel/presentation/lending-dto.js';

/**
 * Catalogue request and response shapes. Requests only shape and coerce; the
 * entities validate the business rules (and do again when a change is applied).
 */

const text = (max: number) => z.string().trim().max(max);
const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const version = z.int().min(1).optional();
const accountNumber = text(34)
  .nullish()
  .transform((v) => (v ? v : null));

// ── Providers ────────────────────────────────────────────────────────────────

export const ProviderSchema = z.strictObject({
  code: z.string().trim(),
  name: text(100),
  colorHex: z.string().trim().default('#E0A70B'),
  icon: z.string().trim().default('Landmark'),
  displayOrder: int(0, 999).default(0),
  fundingAccountNo: accountNumber,
  collectionAccountNo: accountNumber,
  nplThresholdDays: int(1, 3650).default(90),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
});
/**
 * A new provider, optionally with the capital it starts with: posted to its
 * fund (Cash / Capital) when the provider is approved, under the bank's
 * reference for the transfer.
 */
export const ProviderCreateSchema = ProviderSchema.extend({
  initialCapital: z
    .union([z.string(), z.number()])
    .nullish()
    .transform((v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim()))
    .refine((v) => v === null || parseUserAmount(v) !== null, 'Enter a positive amount with at most two decimals.'),
  capitalReference: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null))
    .pipe(reference.nullable()),
}).superRefine((value, ctx) => {
  if (value.initialCapital && !value.capitalReference) {
    ctx.addIssue({
      code: 'custom',
      path: ['capitalReference'],
      message: 'Enter the bank reference of the capital transfer.',
    });
  }
});
export const ProviderUpdateSchema = ProviderSchema.extend({ version });
export const TermsSchema = z.strictObject({ content: z.string().trim().min(20, 'Terms must be at least a sentence long.').max(50_000) });

const FiguresDto = z.object({ productCount: z.int(), cash: z.int().nullable(), loansReceivable: z.int().nullable() });

export const ProviderDto = apiSchema(
  'LendingProvider',
  z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    colorHex: z.string(),
    icon: z.string(),
    displayOrder: z.int(),
    fundingAccountNo: z.string().nullable(),
    collectionAccountNo: z.string().nullable(),
    nplThresholdDays: z.int(),
    status: z.string(),
    reservedFunds: z.int(),
    version: z.int(),
    updatedAt: isoDateTime(),
  }),
);

export const ProviderListItemDto = apiSchema(
  'LendingProviderListItem',
  ProviderDto.zod.extend({ figures: FiguresDto }),
);

export const ProviderDetailDto = apiSchema(
  'LendingProviderDetail',
  z.object({
    provider: ProviderDto.zod,
    products: z.array(z.object({ id: z.string(), name: z.string(), code: z.string(), status: z.string() })),
    terms: z.array(
      z.object({
        id: z.string(),
        version: z.int(),
        content: z.string(),
        isActive: z.boolean(),
        publishedAt: isoDateTime(),
      }),
    ),
    funds: z.object({ cash: z.int(), reserved: z.int(), available: z.int() }).nullable(),
  }),
);

// ── Products ─────────────────────────────────────────────────────────────────

const PenaltyRuleSchema = z.object({
  fromDay: int(1, 3650),
  toDay: z
    .union([z.coerce.number().int().min(1).max(3650), z.null(), z.literal('')])
    .transform((v) => (v === '' ? null : v)),
  type: z.enum(PENALTY_TYPES),
  value: decimalText,
  frequency: z.enum(PENALTY_FREQUENCIES),
});

const CycleSchema = z.object({
  enabled: formBoolean,
  metric: z.enum(LOAN_CYCLE_METRICS),
  lateSetsBack: formBoolean.default(false),
  cycles: z.array(z.coerce.number().int()).max(10),
  grades: z
    .array(
      z.object({
        label: text(20),
        minScore: z.coerce.number().int(),
        percents: z.array(z.coerce.number()),
      }),
    )
    .max(10),
});

export const ProductSchema = z.strictObject({
  providerId: LendingId,
  code: z.string().trim(),
  name: text(100),
  description: text(2000).default(''),
  minAmount: decimalText,
  maxAmount: decimalText,
  durationDays: int(1, 3650),
  installmentCount: int(1, 120),
  serviceFeeType: z.enum(SERVICE_FEE_TYPES),
  serviceFeeValue: decimalText,
  interestType: z.enum(INTEREST_TYPES),
  interestValue: decimalText,
  interestBasis: z.enum(INTEREST_BASES),
  accrueInterestAfterMaturity: formBoolean,
  penaltyRules: z.array(PenaltyRuleSchema).max(20),
  allowConcurrentLoans: formBoolean.default(false),
  requiresReview: formBoolean.default(false),
  requiresScoring: formBoolean.default(true),
  documentTypeIds: z.array(LendingId).max(20).default([]),
  eligibilityFilter: z.record(text(100).min(1), text(500).min(1)).nullable().default(null),
  eligibilityListId: LendingId.nullish().transform((v) => v || null),
  cycleConfig: CycleSchema.nullable().default(null),
});
export const ProductUpdateSchema = ProductSchema.extend({ version });
export const ProductStatusSchema = z.strictObject({ status: z.enum(['ACTIVE', 'INACTIVE']) });
export const TiersSchema = z.strictObject({
  tiers: z
    .array(
      z.object({
        minScore: z.coerce.number().int().min(0),
        maxScore: z.coerce.number().int().min(0),
        maxAmount: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
      }),
    )
    .max(50),
});
export const QuoteSchema = z.strictObject({ amount: z.union([z.string(), z.number()]) });

const ProductCore = z.object({
  id: z.string(),
  providerId: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string(),
  status: z.string(),
  minAmount: z.string(),
  maxAmount: z.string(),
  durationDays: z.int(),
  installmentCount: z.int(),
  serviceFeeType: z.string(),
  serviceFeeValue: z.string(),
  interestType: z.string(),
  interestValue: z.string(),
  interestBasis: z.string(),
  accrueInterestAfterMaturity: z.boolean(),
  penaltyRules: z.array(
    z.object({
      fromDay: z.int(),
      toDay: z.int().nullable(),
      type: z.string(),
      value: z.string(),
      frequency: z.string(),
    }),
  ),
  allowConcurrentLoans: z.boolean(),
  requiresReview: z.boolean(),
  requiresScoring: z.boolean(),
  documentTypeIds: z.array(z.string()),
  eligibilityFilter: z.record(z.string(), z.string()).nullable(),
  eligibilityListId: z.string().nullable(),
  cycleConfig: z
    .object({
      enabled: z.boolean(),
      metric: z.string(),
      lateSetsBack: z.boolean(),
      cycles: z.array(z.int()),
      grades: z.array(z.object({ label: z.string(), minScore: z.int(), percents: z.array(z.int()) })),
    })
    .nullable(),
  tiers: z.array(z.object({ minScore: z.int(), maxScore: z.int(), maxAmount: z.string() })),
  version: z.int(),
  updatedAt: isoDateTime(),
});

export const ProductDto = apiSchema('LendingProduct', ProductCore);

export const ProductListItemDto = apiSchema(
  'LendingProductListItem',
  ProductCore.extend({
    provider: z.object({ name: z.string(), colorHex: z.string(), icon: z.string() }).nullable(),
    serviceFee: z.string(),
    interest: z.string(),
    hasPenalties: z.boolean(),
    loanCount: z.int(),
    openLoanCount: z.int(),
  }),
);

export const ProductFormOptionsDto = apiSchema(
  'LendingProductFormOptions',
  z.object({
    providers: z.array(z.object({ id: z.string(), name: z.string() })),
    documentTypes: z.array(
      z.object({
        id: z.string(),
        providerId: z.string(),
        name: z.string(),
        kind: z.string(),
        requiresExpiry: z.boolean(),
        status: z.string(),
      }),
    ),
    /** The bank's documents; `askAboveAmount` (decimal text) when only larger products ask for one. */
    bankDocuments: z.array(z.object({ name: z.string(), askAboveAmount: z.string().nullable() })),
    lists: z.array(
      z.object({ id: z.string(), providerId: z.string(), name: z.string(), entryCount: z.int() }),
    ),
  }),
);

export const QuoteDto = apiSchema(
  'LendingQuote',
  // Money in minor units (100 = 1.00), like every other lending response.
  z.object({
    currency: z.string(),
    principal: z.int(),
    fee: z.int(),
    taxOnFee: z.int(),
    interest: z.int(),
    taxOnInterest: z.int(),
    totalRepayable: z.int(),
    disbursementDate: z.string(),
    maturityDate: z.string(),
    // Each payment on its due date: the installment's principal, and the amount
    // paid then (that principal with the fees, interest and tax accrued by then).
    schedule: z.array(z.object({ number: z.int(), dueDate: z.string(), principal: z.int(), amount: z.int() })),
    penaltyRules: z.array(
      z.object({
        fromDay: z.int(),
        toDay: z.int().nullable(),
        type: z.string(),
        value: z.string(),
        frequency: z.string(),
      }),
    ),
  }),
);

// ── Taxes ────────────────────────────────────────────────────────────────────

export const TaxSchema = z.strictObject({
  name: text(60),
  ratePercent: z.union([z.string(), z.number()]).transform((v) => String(v).trim()),
  appliesToFee: formBoolean,
  appliesToInterest: formBoolean,
  appliesToPenalty: formBoolean,
  status: z.enum(['ACTIVE', 'INACTIVE']),
});
export const TaxUpdateSchema = TaxSchema.extend({ version });

export const TaxDto = apiSchema(
  'LendingTax',
  z.object({
    id: z.string(),
    name: z.string(),
    ratePercent: z.string(),
    appliesToFee: z.boolean(),
    appliesToInterest: z.boolean(),
    appliesToPenalty: z.boolean(),
    status: z.string(),
    version: z.int(),
    updatedAt: isoDateTime(),
  }),
);

// ── Document types ───────────────────────────────────────────────────────────

const DocumentTypeFields = {
  name: text(100),
  description: text(300).default(''),
  requiresExpiry: formBoolean.default(false),
  /** Asked only by products lending more than this; empty: by every product. */
  askAboveAmount: z
    .union([z.literal(''), z.null(), amountText])
    .optional()
    .transform((v) => v || null),
  status: z.enum(['ACTIVE', 'INACTIVE']).default('ACTIVE'),
  sortOrder: int(0, 999).default(0),
};
export const DocumentTypeSchema = z.strictObject({
  ...DocumentTypeFields,
  scope: z.enum(['GLOBAL', 'PRODUCT']),
  providerId: LendingId.nullish().transform((v) => v || null),
  kind: z.enum(DOCUMENT_KIND_KEYS).default('FILE'),
});
export const DocumentTypeUpdateSchema = z.strictObject({ ...DocumentTypeFields, version });

export const DocumentTypeDto = apiSchema(
  'LendingDocumentType',
  z.object({
    id: z.string(),
    scope: z.string(),
    providerId: z.string().nullable(),
    providerName: z.string().nullable(),
    name: z.string(),
    description: z.string(),
    kind: z.string(),
    requiresExpiry: z.boolean(),
    /** Decimal text; null when every product asks for it. */
    askAboveAmount: z.string().nullable(),
    status: z.string(),
    sortOrder: z.int(),
    approvedDocuments: z.int(),
    products: z.array(z.object({ name: z.string(), status: z.string() })),
    version: z.int(),
  }),
);

// ── Eligibility lists ────────────────────────────────────────────────────────

/** A file in a JSON body (base64), as AppCore carries files. */
export const Base64File = z
  .object({ name: z.string().trim().min(1).max(255), content: z.string().max(16_000_000) })
  .transform((f) => ({ name: f.name, bytes: new Uint8Array(Buffer.from(f.content, 'base64')) }));

export const CreateListSchema = z.strictObject({
  providerId: LendingId,
  name: z.string(),
  description: z.string().nullish(),
  file: Base64File,
});
export const ImportListSchema = z.strictObject({
  mode: z.enum(['replace', 'append']).default('replace'),
  file: Base64File,
});

export const EligibilityListDto = apiSchema(
  'LendingEligibilityList',
  z.object({
    id: z.string(),
    providerId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    fileName: z.string().nullable(),
    entryCount: z.int(),
    productCount: z.int(),
    updatedBy: z.string().nullable(),
    updatedAt: isoDateTime(),
  }),
);

const RejectionDto = z.object({ row: z.int(), value: z.string(), reason: z.string() });

export const ListImportDto = apiSchema(
  'LendingListImport',
  z.object({
    list: EligibilityListDto.zod,
    summary: z.object({
      added: z.int(),
      unchanged: z.int(),
      removed: z.int(),
      duplicatesInFile: z.int(),
      rejected: z.int(),
      /** Distinct valid numbers in the file. */
      inFile: z.int(),
      /** Numbers on the list once the file is loaded. */
      total: z.int(),
    }),
    rejections: z.array(RejectionDto),
  }),
);

// ── Credit scoring ───────────────────────────────────────────────────────────

export const ScoringModelSchema = z.strictObject({
  parameters: z
    .array(
      z.object({
        field: text(100),
        name: text(100).optional(),
        weight: z.coerce.number().int(),
        rules: z
          .array(
            z.object({
              operator: z.enum(SCORING_OPERATORS),
              value: text(500),
              score: z.coerce.number().int(),
            }),
          )
          .max(50),
      }),
    )
    .max(50),
});

export const DataSetSchema = z.strictObject({
  name: text(80),
  columns: z
    .array(
      z.object({
        name: text(60),
        type: z.enum(DATA_COLUMN_TYPES),
        isIdentifier: formBoolean,
        /** The values a text column may hold; none or empty: any text. */
        options: z.array(text(100)).max(100).optional(),
      }),
    )
    .max(60),
});

/** A data set's new name and columns; `version` is the one the editor read. */
export const DataSetUpdateSchema = DataSetSchema.extend({ version: z.int().min(1) });

export const UploadSchema = z.strictObject({ file: Base64File });

export const ScoringFieldDto = z.object({
  key: z.string(),
  label: z.string(),
  group: z.string(),
  source: z.string(),
  type: z.string(),
  unit: z.string().optional(),
  options: z.array(z.string()).optional(),
  /** The options are the only values the field holds (a data set column's list). */
  strict: z.boolean().optional(),
});

const DataColumnDto = z.object({
  name: z.string(),
  type: z.string(),
  isIdentifier: z.boolean(),
  options: z.array(z.string()).optional(),
});

export const DataSetDto = apiSchema(
  'LendingDataSet',
  z.object({
    id: z.string(),
    name: z.string(),
    columns: z.array(DataColumnDto),
    rowCount: z.int(),
    version: z.int(),
    recentUploads: z.array(
      z.object({
        id: z.string(),
        fileName: z.string(),
        totalRows: z.int(),
        acceptedRows: z.int(),
        rejectedRows: z.int(),
        uploadedBy: z.string().nullable(),
        createdAt: isoDateTime(),
      }),
    ),
  }),
);

export const CreditScoringDto = apiSchema(
  'LendingCreditScoring',
  z.object({
    providerId: z.string(),
    model: z.object({
      parameters: z.array(
        z.object({
          field: z.string(),
          weight: z.int(),
          rules: z.array(
            z.object({ field: z.string(), operator: z.string(), value: z.string(), score: z.int() }),
          ),
        }),
      ),
      split: z.boolean(),
    }),
    catalogue: z.array(ScoringFieldDto),
    dataSets: z.array(DataSetDto.zod),
    bankSimulated: z.boolean(),
  }),
);

export const SampleColumnsDto = apiSchema(
  'LendingSampleColumns',
  z.object({
    columns: z.array(
      DataColumnDto.extend({
        /** The different values of a text column in the sample, to offer as its list. */
        seen: z.array(z.string()),
      }),
    ),
    sampledRows: z.int(),
  }),
);

export const UploadResultDto = apiSchema(
  'LendingDataUploadResult',
  z.object({
    accepted: z.int(),
    rejected: z.int(),
    totalRows: z.int(),
    rejections: z.array(z.object({ row: z.int(), reason: z.string() })),
  }),
);
