// Shared domain types. SQL Server has no Prisma enums, so these unions are the
// single source of truth for what the String status columns may contain.

export const LOAN_STATUSES = [
  'PENDING_DISBURSEMENT',
  'ACTIVE',
  'PAID_OFF',
  'WRITTEN_OFF',
  'DISBURSEMENT_FAILED',
  'REVERSED',
] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];

/** Loans that still carry principal on the books or are about to. */
export const OPEN_LOAN_STATUSES: LoanStatus[] = ['PENDING_DISBURSEMENT', 'ACTIVE'];

/**
 * AWAITING_DOCUMENTS: sent while some of the borrower's documents were still
 * being checked; it moves on by itself (to SUBMITTED, or straight to a loan)
 * once they are all approved. LAPSED: it waited too long, or what it was
 * agreed on changed meanwhile (the reason is its review note).
 */
export const APPLICATION_STATUSES = [
  'AWAITING_DOCUMENTS',
  'SUBMITTED',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'LAPSED',
  'DISBURSED',
  'FAILED',
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** Applications still waiting for something: they count against the borrower's limit. */
export const OPEN_APPLICATION_STATUSES: ApplicationStatus[] = ['AWAITING_DOCUMENTS', 'SUBMITTED'];

/**
 * UNCONFIRMED: core banking refused the payout or gave no clear answer, and
 * the loan was booked anyway (the money may have arrived) until
 * reconciliation shows whether it did: SUCCEEDED, or FAILED with the loan
 * reversed. FAILED alone means nothing was paid.
 */
export const DISBURSEMENT_STATUSES = [
  'PENDING',
  'SENT',
  'SUCCEEDED',
  'FAILED',
  'UNKNOWN',
  'UNCONFIRMED',
  'REVERSED',
] as const;
export type DisbursementStatus = (typeof DISBURSEMENT_STATUSES)[number];

export const PAYMENT_INTENT_STATUSES = ['PENDING', 'COMPLETED', 'FAILED', 'EXPIRED'] as const;
export type PaymentIntentStatus = (typeof PAYMENT_INTENT_STATUSES)[number];

export const REPAYMENT_CHANNELS = ['SUPERAPP', 'MANUAL', 'TEST'] as const;
export type RepaymentChannel = (typeof REPAYMENT_CHANNELS)[number];

export const PRODUCT_STATUSES = ['DRAFT', 'ACTIVE', 'INACTIVE'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const JOURNAL_TYPES = [
  'CAPITAL',
  'DISBURSEMENT',
  'ACCRUAL',
  'REPAYMENT',
  'REVERSAL',
  'WRITE_OFF',
  'REFUND',
  'TAX_REMITTANCE',
  'ADJUSTMENT',
  'COLLECTION',
  'COLLECTION_TRANSFER',
] as const;
export type JournalType = (typeof JOURNAL_TYPES)[number];

export const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/** GLOBAL: the bank's, from every borrower. PRODUCT: a provider's, asked for by its products. */
export const DOCUMENT_SCOPES = ['GLOBAL', 'PRODUCT'] as const;
export type DocumentScope = (typeof DOCUMENT_SCOPES)[number];

export const BORROWER_DOCUMENT_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'SUPERSEDED',
  'WITHDRAWN',
] as const;
export type BorrowerDocumentStatus = (typeof BORROWER_DOCUMENT_STATUSES)[number];

export const PENDING_CHANGE_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'FAILED',
] as const;
export type PendingChangeStatus = (typeof PENDING_CHANGE_STATUSES)[number];

// --------------------------------------
// PERMISSIONS
// --------------------------------------

export const PERMISSION_ACTIONS = ['read', 'create', 'update', 'delete', 'approve'] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export type ModulePermission = Partial<Record<PermissionAction, boolean>>;
export type Permissions = Record<string, ModulePermission>;

export interface SessionUser {
  id: string;
  fullName: string;
  email: string;
  phoneNumber: string;
  status: string;
  role: string;
  roleId: string;
  permissions: Permissions;
  passwordChangeRequired: boolean;
  /** Set for staff who belong to one provider; they never see another's data. */
  providerId: string | null;
}
