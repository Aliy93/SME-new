import { z } from 'zod';
import { apiSchema, isoDateTime } from '#core/presentation/openapi/api-schema.js';
import { ELIGIBILITY_REASON_CODES } from '#modules/lending/origination/domain/eligibility.js';
import { LoanViewSchema } from '#modules/lending/servicing/presentation/servicing.dto.js';
import { amountText, LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';
import { MAX_PART_BASE64, SHA256_HEX } from '#modules/lending/borrowers/domain/upload.js';
import { MAX_DOCUMENT_BYTES } from '#modules/lending/domain/document-files.js';

export const Money = z.int();

/**
 * A loan as the app shows it. `payoutUnconfirmed`: core banking did not
 * confirm the payout, so the bank is checking whether the money arrived (the
 * loan is cancelled and nothing is owed if it did not).
 * `staffRepaymentPending`: a repayment made at the bank waits for approval.
 * The loan takes no wallet payment while either is so.
 */
const AppLoanViewSchema = LoanViewSchema.extend({
  payoutUnconfirmed: z.boolean(),
  staffRepaymentPending: z.boolean(),
});

export const BrandingDto = apiSchema(
  'LendingBranding',
  z.object({
    name: z.string(),
    logo: z.string().nullable(),
    supportPhone: z.string().nullable(),
    currency: z.string(),
    /** The money format ("format.*" settings, keyed as stored): the app formats amounts as the console does. */
    formats: z.record(z.string(), z.union([z.string(), z.number()])),
    testLoginEnabled: z.boolean(),
  }),
);

export const SignInDto = apiSchema(
  'LendingBorrowerSignIn',
  z.object({ isNew: z.boolean(), isTest: z.boolean(), expiresAt: isoDateTime() }),
);

export const MeDto = apiSchema(
  'LendingBorrowerMe',
  z.object({
    phoneNumber: z.string(),
    fullName: z.string().nullable(),
    isNpl: z.boolean(),
    isTest: z.boolean(),
    openLoans: z.int(),
  }),
);

/** Why a borrower cannot borrow, as a code the app translates; `reason` is the English text. */
const ReasonCode = z.enum(ELIGIBILITY_REASON_CODES);
const ReasonParams = z.record(z.string(), z.union([z.string(), z.number()]));

/** `chosen`: the account in use, the one the borrower chose or their only one (none while they must still choose). */
const AccountSchema = z.object({
  accountNumber: z.string(),
  accountName: z.string().nullable(),
  chosen: z.boolean(),
});

const DocumentItemSchema = z.object({
  typeId: z.string(),
  name: z.string(),
  description: z.string(),
  kind: z.string(),
  requiresExpiry: z.boolean(),
  providerName: z.string().nullable(),
  status: z.string(),
  satisfied: z.boolean(),
  approved: z
    .object({ fileName: z.string().nullable(), value: z.string().nullable(), expiresOn: z.string().nullable() })
    .nullable(),
  pending: z
    .object({
      fileName: z.string().nullable(),
      value: z.string().nullable(),
      expiresOn: z.string().nullable(),
      submittedAt: z.string(),
    })
    .nullable(),
  rejected: z.object({ reason: z.string().nullable() }).nullable(),
});

export const HomeDto = apiSchema(
  'LendingBorrowerHome',
  z.object({
    providers: z.array(
      z.object({ id: z.string(), name: z.string(), colorHex: z.string(), icon: z.string(), openLoans: z.int() }),
    ),
    loans: z.array(AppLoanViewSchema.extend({ providerId: z.string() })),
    /** Open applications: SUBMITTED (with a loan officer) or AWAITING_DOCUMENTS. */
    pending: z.array(
      z.object({ id: z.string(), productName: z.string(), providerId: z.string(), amount: Money, status: z.string() }),
    ),
    accounts: z.array(AccountSchema),
  }),
);

export const ProfileDto = apiSchema(
  'LendingBorrowerProfile',
  z.object({
    accounts: z.array(AccountSchema.extend({ source: z.string(), verifiedAt: isoDateTime() })),
    loansByStatus: z.record(z.string(), z.int()),
    borrowed: Money,
    documents: z.array(DocumentItemSchema),
    supportPhone: z.string().nullable(),
    offersBySms: z.boolean(),
  }),
);

export const OffersChoiceSchema = z.strictObject({ accepts: z.boolean() });

export const BorrowerProductDto = apiSchema(
  'LendingBorrowerProduct',
  z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    description: z.string(),
    providerId: z.string(),
    providerName: z.string(),
    providerColor: z.string(),
    providerIcon: z.string(),
    minAmount: Money,
    maxAmount: Money,
    durationDays: z.int(),
    installmentCount: z.int(),
    serviceFee: z.string(),
    interest: z.string(),
    hasPenalties: z.boolean(),
    requiresReview: z.boolean(),
  }),
);

export const BorrowerEligibilityDto = apiSchema(
  'LendingBorrowerEligibility',
  z.object({
    eligible: z.boolean(),
    reason: z.string(),
    reasonCode: ReasonCode,
    reasonParams: ReasonParams,
    product: z.object({ name: z.string(), requiresReview: z.boolean() }).nullable(),
    minAmount: Money,
    maxAmount: Money,
    documents: z.array(DocumentItemSchema),
    /** Every document approved: applying goes straight on. */
    documentsReady: z.boolean(),
    /** Every document sent: applying is possible, and waits while any is still being checked. */
    documentsSent: z.boolean(),
    /** The usual time to review a document, in hours; 0 when no target is set. */
    reviewHours: z.int(),
    terms: z
      .object({ id: z.string(), version: z.int(), content: z.string(), alreadyAccepted: z.boolean() })
      .nullable(),
    accounts: z.array(AccountSchema),
  }),
);

export const ProviderCreditDto = apiSchema(
  'LendingProviderCredit',
  z.object({
    providerId: z.string(),
    currency: z.string(),
    maxLimit: Money,
    available: Money,
    committed: Money,
    offers: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        description: z.string(),
        minAmount: Money,
        maxAmount: Money,
        durationDays: z.int(),
        installmentCount: z.int(),
        serviceFee: z.string(),
        interest: z.string(),
        penalties: z.array(z.string()),
        feeRule: z.object({ type: z.string(), value: z.string() }),
        interestRule: z.object({ type: z.string(), value: z.string(), basis: z.string() }),
        requiresReview: z.boolean(),
        ceiling: Money,
        available: Money,
        floor: Money,
        eligible: z.boolean(),
        reason: z.string(),
        reasonCode: ReasonCode,
        reasonParams: ReasonParams,
        /** What a round amount costs in money, for the offer card. */
        example: z.object({ amount: Money, totalRepayable: Money }).nullable(),
        committed: Money,
        documentsNeeded: z.int(),
        documentsWaiting: z.int(),
      }),
    ),
  }),
);

export const SubmittedDto = apiSchema(
  'LendingApplicationSubmitted',
  z.object({
    applicationId: z.string(),
    applicationNo: z.string(),
    status: z.string(),
    loanId: z.string().nullable(),
    disbursement: z.string().nullable(),
  }),
);

export const BorrowerApplicationDto = apiSchema(
  'LendingBorrowerApplication',
  z.object({
    id: z.string(),
    applicationNo: z.string(),
    productName: z.string(),
    providerName: z.string(),
    requestedAmount: Money,
    approvedAmount: Money.nullable(),
    status: z.string(),
    reviewNote: z.string().nullable(),
    loanId: z.string().nullable(),
    documents: z.array(z.object({ name: z.string(), version: z.int() })),
    /** While it waits for documents: where each one stands (empty otherwise, and in lists). */
    checklist: z.array(DocumentItemSchema),
    /** While it waits for documents: when it lapses if they are not all approved. */
    lapsesAt: isoDateTime().nullable(),
    /** The usual time to review a document, in hours; 0 when no target is set (and in lists). */
    reviewHours: z.int(),
    createdAt: isoDateTime(),
  }),
);

export const BorrowerLoanDto = apiSchema('LendingBorrowerLoan', AppLoanViewSchema);

export const RepayStartedDto = apiSchema(
  'LendingRepaymentStarted',
  z.object({
    transactionId: z.string(),
    status: z.string(),
    paymentToken: z.string().nullable(),
    receiptNo: z.string().nullable(),
    /** When a payment still waiting for the PIN stops being accepted; null once completed. */
    expiresAt: isoDateTime().nullable(),
  }),
);

export const PendingPaymentDto = apiSchema(
  'LendingPendingPayment',
  z.object({
    /** The wallet payment in flight, or null: kept by the server, never in the browser. */
    payment: z
      .object({
        transactionId: z.string(),
        loanId: z.string(),
        loanNumber: z.string(),
        productName: z.string(),
        providerName: z.string(),
        currency: z.string(),
        /** Minor units. */
        amount: z.int(),
        startedAt: isoDateTime(),
        /** When the server stops waiting for the confirmation. */
        expiresAt: isoDateTime(),
      })
      .nullable(),
  }),
);

export const PaymentStatusDto = apiSchema(
  'LendingPaymentStatus',
  z.object({ status: z.string(), loanId: z.string(), receiptNo: z.string().nullable() }),
);

export const DocumentItemDto = apiSchema('LendingBorrowerDocumentItem', DocumentItemSchema);

export const DocumentSubmittedDto = apiSchema(
  'LendingDocumentSubmitted',
  z.object({ id: z.string(), version: z.int(), replacesApproved: z.boolean() }),
);

export const AccountsRefreshedDto = apiSchema(
  'LendingAccountsRefreshed',
  z.object({ fullName: z.string().nullable(), accounts: z.array(AccountSchema) }),
);

// ── Requests ─────────────────────────────────────────────────────────────────

export const ConnectSchema = z.strictObject({ superAppToken: z.string().trim().max(8000).optional() });
export const TestLoginSchema = z.strictObject({
  phone: z.string().trim().max(20),
  fullName: z.string().trim().max(100).optional(),
});
export const AmountSchema = z.strictObject({ amount: amountText });
export const ApplySchema = z.strictObject({
  productId: LendingId,
  amount: amountText,
  accountNumber: z.string().trim().min(1, 'Choose the account to receive the loan.').max(34),
  acceptedTermsId: LendingId.nullish(),
});
/** A file to be sent in pieces: its name, size and (when the app can work it out) SHA-256. */
export const UploadStartSchema = z.strictObject({
  fileName: z.string().trim().min(1).max(255),
  size: z.int().min(1).max(MAX_DOCUMENT_BYTES),
  sha256: z.string().trim().regex(SHA256_HEX, 'A SHA-256 is 64 hexadecimal characters.').nullish(),
});
/** One piece, as base64; `index` from 0. */
export const UploadPartSchema = z.strictObject({
  index: z.int().min(0).max(1000),
  content: z.string().min(1).max(MAX_PART_BASE64),
});

export const UploadStartedDto = apiSchema(
  'LendingUploadStarted',
  z.object({
    uploadId: z.string(),
    /** Bytes per piece (the last one holds what is left). */
    partBytes: z.int(),
    parts: z.int(),
    expiresAt: isoDateTime(),
  }),
);

export const UploadPartDto = apiSchema('LendingUploadPart', z.object({ index: z.int(), parts: z.int() }));

export const ChooseAccountSchema = z.strictObject({
  accountNumber: z.string().trim().min(1, 'Choose one of your accounts.').max(34),
});
export const DocumentUploadSchema = z.strictObject({
  documentTypeId: LendingId,
  /** The file whole, as base64: older app copies. The app sends `uploadId` instead. */
  file: z
    .object({ name: z.string().trim().min(1).max(255), content: z.string().max(8_000_000) })
    .transform((f) => ({ name: f.name, bytes: new Uint8Array(Buffer.from(f.content, 'base64')) }))
    .nullish(),
  /** A file sent in pieces (POST /uploads, then its parts). */
  uploadId: z.uuid().nullish(),
  value: z.string().max(1000).nullish(),
  expiresOn: z.string().trim().max(10).nullish(),
});
