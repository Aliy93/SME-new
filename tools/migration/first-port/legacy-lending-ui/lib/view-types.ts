/**
 * Shapes of the data the lending pages receive from backend views.
 *
 * Copied from the backend modules that build them (modules/lending/application:
 * loan-view, provider-credit, approval-view, settings), which cannot be imported
 * here because they use the database. Keep them in step when a view changes.
 */
import type { LoanTerms } from './lending/terms';

/**
 * What a loan owes right now, for display.
 *
 * Stored balances are current to the last accrual (normally last night). The
 * gap to today — usually zero or one day — is accrued in memory here, so every
 * screen shows today's figure without writing anything. The previous system
 * replayed each loan's entire history from its first day on every page load,
 * for every loan on the page, which is why the dashboard slowed as the book
 * grew — and it did so with a different formula from the one the ledger used.
 */

export type InstallmentStatus = 'PAID' | 'OVERDUE' | 'DUE_TODAY' | 'UPCOMING' | 'WRITTEN_OFF';

export interface InstallmentView {
  number: number;
  dueDate: string;
  principalDue: number;
  principalPaid: number;
  penaltyAccrued: number;
  penaltyPaid: number;
  status: InstallmentStatus;
}

export interface LoanView {
  id: string;
  loanNumber: string;
  status: string;
  productName: string;
  providerName: string;
  currency: string;
  principal: number;
  disbursementAccount: string;
  disbursementDate: string | null;
  maturityDate: string | null;
  asOf: string;
  accruedThrough: string | null;
  outstanding: {
    principal: number;
    interest: number;
    fee: number;
    penalty: number;
    tax: number;
    total: number;
  };
  credit: number;
  lifetime: {
    interestAccrued: number;
    feeCharged: number;
    penaltyAccrued: number;
    taxAccrued: number;
    principalPaid: number;
    interestPaid: number;
    feePaid: number;
    penaltyPaid: number;
    taxPaid: number;
    writtenOff: number;
  };
  daysPastDue: number;
  overduePrincipal: number;
  /** What must be paid today to clear all arrears (overdue principal plus every charge owed). */
  amountDueNow: number;
  nextInstallment: { number: number; dueDate: string; amount: number } | null;
  installments: InstallmentView[];
  terms: LoanTerms;
  repaymentBehavior: string | null;
  createdAt: string;
  closedAt: string | null;
}

export interface RepaymentView {
  id: string;
  receiptNo: string;
  amount: number;
  valueDate: string;
  channel: string;
  status: string;
  principal: number;
  interest: number;
  fee: number;
  penalty: number;
  tax: number;
  excess: number;
  externalReference: string | null;
  reversalReason: string | null;
  receivedAt: string;
}

/**
 * One provider's whole offer to one borrower: what they may borrow, from which
 * product, and how much of their limit is already spent.
 *
 * The borrower dashboard needs this for every product of the provider it is
 * showing. Asking the per-product eligibility endpoint once per product would
 * work, but it refreshes core banking each time — so a provider with four
 * products meant four statement pulls from the bank, and four of the borrower's
 * thirty eligibility checks a minute. Here the bank is asked once, up front,
 * and the products are then evaluated against the stored figures.
 */

export interface ProductOffer {
  id: string;
  name: string;
  description: string;
  /** The product's own floor and ceiling, for the "credit limit x to y" line. */
  minAmount: number;
  maxAmount: number;
  durationDays: number;
  installmentCount: number;
  serviceFee: string;
  interest: string;
  penalties: string[];
  requiresReview: boolean;
  /** What this borrower is approved for, before deducting what they owe. */
  ceiling: number;
  /** What they can draw right now. Zero unless `eligible`. */
  available: number;
  /** The smallest loan this product writes. */
  floor: number;
  eligible: boolean;
  reason: string;
  /** Principal owed to this provider, plus amounts awaiting a decision. */
  committed: number;
  /** Documents this product asks for that are not yet approved; applying waits for them. */
  documentsNeeded: number;
  /** Of those, how many are already sent and waiting for review. */
  documentsWaiting: number;
}

export interface ProviderCredit {
  providerId: string;
  currency: string;
  /** The best ceiling across the provider's products — the borrower's limit. */
  maxLimit: number;
  /** The largest single loan they could take right now. */
  available: number;
  /** Principal owed to this provider, plus anything awaiting a decision. */
  committed: number;
  offers: ProductOffer[];
}

/**
 * A change request as a checker should read it.
 *
 * The queue used to show the stored payload: field keys, and anything nested
 * dumped as JSON. That asks the approver to read `serviceFeeType: PERCENT` next
 * to `serviceFeeValue: 2` and work out what borrowers will pay. Here each kind
 * of request says what it is about, what approving it does, and which fields
 * change — labelled, formatted, and compared with the record as it is now.
 */

export type Display =
  | { type: 'text'; text: string; mono?: boolean; muted?: boolean }
  | { type: 'long'; text: string }
  | { type: 'color'; hex: string }
  | { type: 'icon'; icon: string; color: string }
  | { type: 'list'; items: string[] }
  | { type: 'table'; columns: string[]; rows: string[][] };

export type SettingType = 'number' | 'string' | 'boolean' | 'select' | 'image';
export type SettingCategory = 'platform' | 'lending' | 'payments' | 'notifications' | 'security';

export interface SettingDefinition {
  key: string;
  label: string;
  description: string;
  category: SettingCategory;
  type: SettingType;
  default: string | number | boolean;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  /** Shown beside the input so the label does not have to carry the unit. */
  unit?: string;
  /** Changing it goes through maker-checker when that is switched on. */
  sensitive?: boolean;
}
