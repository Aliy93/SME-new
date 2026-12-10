import { z } from 'zod';
import { apiSchema, isoDateTime } from '#core/presentation/openapi/api-schema.js';
import type { EligibilityResult } from '../domain/eligibility.js';

const Money = z.int();

export const EligibilitySchema = z.object({
  eligible: z.boolean(),
  reason: z.string(),
  score: z.int().nullable(),
  maxScore: z.int().nullable(),
  breakdown: z.array(
    z.object({ parameter: z.string(), weight: z.int(), points: z.int(), matchedRule: z.string().nullable() }),
  ),
  minAmount: Money,
  maxAmount: Money,
  limits: z.object({
    productMax: Money,
    tierMax: Money.nullable(),
    ceiling: Money,
    cyclePercent: z.number().nullable(),
    cycleStage: z.string().nullable(),
    outstandingWithProvider: Money,
  }),
});

export const EligibilityDto = apiSchema('LendingEligibility', EligibilitySchema);
export const eligibilityDto = (r: EligibilityResult): z.infer<typeof EligibilitySchema> => ({
  ...r,
  breakdown: r.breakdown.map((b) => ({ ...b })),
  limits: { ...r.limits },
});

const ChecklistItemSchema = z.object({
  typeId: z.string(),
  name: z.string(),
  scope: z.string(),
  providerName: z.string().nullable(),
  kind: z.string(),
  status: z.string(),
  satisfied: z.boolean(),
  approved: z
    .object({
      id: z.string(),
      version: z.int(),
      fileName: z.string().nullable(),
      value: z.string().nullable(),
      expiresOn: z.string().nullable(),
      reviewedByName: z.string().nullable(),
      reviewedAt: isoDateTime().nullable(),
    })
    .nullable(),
  pendingId: z.string().nullable(),
});

export const ApplicationListItemDto = apiSchema(
  'LendingApplicationListItem',
  z.object({
    id: z.string(),
    applicationNo: z.string(),
    status: z.string(),
    requestedAmount: Money,
    approvedAmount: Money.nullable(),
    score: z.int().nullable(),
    createdAt: isoDateTime(),
    borrower: z.object({ id: z.string(), fullName: z.string().nullable(), phoneNumber: z.string(), isNpl: z.boolean() }),
    product: z.object({ id: z.string(), name: z.string(), requiresReview: z.boolean() }),
    providerName: z.string(),
  }),
);

export const ApplicationDetailDto = apiSchema(
  'LendingApplicationDetail',
  z.object({
    id: z.string(),
    applicationNo: z.string(),
    status: z.string(),
    providerId: z.string(),
    productId: z.string(),
    productName: z.string(),
    providerName: z.string(),
    requestedAmount: Money,
    approvedAmount: Money.nullable(),
    score: z.int().nullable(),
    eligibleAmount: Money.nullable(),
    disbursementAccount: z.string(),
    reviewNote: z.string().nullable(),
    reviewedByName: z.string().nullable(),
    reviewedAt: isoDateTime().nullable(),
    loanId: z.string().nullable(),
    createdAt: isoDateTime(),
    /** While it waits for documents: when it lapses if they are not all approved. */
    lapsesAt: isoDateTime().nullable(),
    /** A loan officer decides (else it becomes a loan as soon as nothing waits). */
    requiresReview: z.boolean(),
    borrower: z.object({
      id: z.string(),
      fullName: z.string().nullable(),
      phoneNumber: z.string(),
      status: z.string(),
      isNpl: z.boolean(),
    }),
    /** The approved documents the decision relied on. */
    /** Once decided: the document versions the decision relied on, as they were then. */
    documentSnapshot: z.array(
      z.object({
        documentId: z.string(),
        documentTypeId: z.string(),
        name: z.string(),
        scope: z.string(),
        version: z.int(),
        fileName: z.string().nullable(),
        value: z.string().nullable(),
        expiresOn: z.string().nullable(),
        approvedBy: z.string().nullable(),
        approvedAt: z.string().nullable(),
      }),
    ),
    /** While open: where the borrower stands on each document today. */
    checklist: z.array(ChecklistItemSchema),
    /** While open: eligibility as of now. */
    now: EligibilitySchema.nullable(),
    /**
     * While it waits with every document approved: why it has not moved on, as
     * the next look would find it. CLOSES: it closes then. BANK_CHECKING,
     * BANK_UNAVAILABLE, APPLICATIONS_PAUSED: it waits for the bank or for
     * applications to reopen. PROVIDER_NOT_LENDING, NOT_ENOUGH_FUNDS: it cannot
     * become a loan yet. Null: nothing holds it. DISBURSEMENTS_PAUSED: nothing
     * is sent to core banking, so it waits; said of one under review too, which
     * cannot be approved until then.
     */
    hold: z
      .object({
        code: z.enum([
          'CLOSES',
          'BANK_CHECKING',
          'BANK_UNAVAILABLE',
          'APPLICATIONS_PAUSED',
          'DISBURSEMENTS_PAUSED',
          'PROVIDER_NOT_LENDING',
          'NOT_ENOUGH_FUNDS',
        ]),
        reason: z.string(),
        /** NOT_ENOUGH_FUNDS: what the fund can lend now. Null for staff of some branches only. */
        available: Money.nullable(),
      })
      .nullable(),
    legacyDocuments: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        fileName: z.string(),
        mimeType: z.string(),
        sizeBytes: z.int(),
        uploadedAt: isoDateTime(),
      }),
    ),
    answers: z.array(z.object({ name: z.string(), value: z.string() })),
  }),
);

export const ApproveResultDto = apiSchema(
  'LendingApplicationApproved',
  z.object({ loanId: z.string(), disbursement: z.string() }),
);

export const DisbursementRowDto = apiSchema(
  'LendingDisbursementRow',
  z.object({
    id: z.string(),
    attemptNo: z.int(),
    status: z.string(),
    amount: Money,
    creditAccount: z.string(),
    cbsReference: z.string().nullable(),
    httpStatus: z.int().nullable(),
    errorMessage: z.string().nullable(),
    createdAt: isoDateTime(),
    completedAt: isoDateTime().nullable(),
    /** A resolution or reconciliation of this attempt waiting for a checker. */
    pendingApprovalId: z.string().nullable(),
    loan: z.object({
      id: z.string(),
      loanNumber: z.string(),
      status: z.string(),
      borrower: z.object({ fullName: z.string().nullable(), phoneNumber: z.string() }),
      providerName: z.string(),
      fundingAccountNo: z.string().nullable(),
    }),
  }),
);

export const DisbursementCountsDto = apiSchema(
  'LendingDisbursementCounts',
  z.object({ counts: z.record(z.string(), z.int()), disbursementsEnabled: z.boolean() }),
);

export const QueueRunDto = apiSchema(
  'LendingDisbursementQueueRun',
  z.object({
    markedUnknown: z.int(),
    /** Interrupted payout requests, the loan booked until reconciliation. */
    bookedUnconfirmed: z.int(),
    attempted: z.int(),
    results: z.record(z.string(), z.int()),
    paused: z.boolean(),
  }),
);

export const ScorePreviewDto = apiSchema(
  'LendingScorePreview',
  z.object({
    total: z.int(),
    maxPossible: z.int(),
    breakdown: z.array(
      z.object({ parameter: z.string(), weight: z.int(), points: z.int(), matchedRule: z.string().nullable() }),
    ),
    values: z.record(z.string(), z.unknown()),
  }),
);
