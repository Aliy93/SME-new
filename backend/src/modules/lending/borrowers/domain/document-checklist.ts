import { dayToIso, type Day } from '#modules/lending/domain/business-date.js';
import { DOCUMENT_KINDS, type DocumentKind } from '#modules/lending/domain/document-kinds.js';
import type { Cents } from '#modules/lending/domain/money.js';
import {
  REQUIREMENT_LABELS,
  requirementState,
  type BorrowerDocumentItem,
  type DocumentSnapshotEntry,
  type RequirementStatus,
} from '#modules/lending/domain/document-requirements.js';

/**
 * Borrower documents, provided once and reused for every loan. The bank's
 * documents (GLOBAL) are asked of everyone and reviewed by bank staff; a
 * provider's documents (PRODUCT) are asked for by the products that list them
 * and reviewed by that provider's staff. Either may be asked only by products
 * lending more than a set amount.
 *
 * A borrower may apply once every document the product asks for is sent; the
 * application waits while any is still being checked. No loan is made until
 * every one is approved and in date.
 *
 * Each upload is a new version. A replacement waits for review while the
 * approved version stays in effect.
 */

/** Versions that can still count: the rest (superseded, withdrawn) are history. */
export const LIVE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

export interface RequiredDocumentType {
  id: string;
  scope: string;
  providerId: string | null;
  /** Null for the bank's documents. */
  providerName: string | null;
  name: string;
  description: string;
  kind: DocumentKind;
  requiresExpiry: boolean;
  /** Asked only by products lending more than this; null: no such limit. */
  askAboveAmount: Cents | null;
}

/** Whether a product lending at most `productMax` asks for this type at all. */
export function askedBy(type: Pick<RequiredDocumentType, 'askAboveAmount'>, productMax: Cents): boolean {
  return type.askAboveAmount === null || productMax > type.askAboveAmount;
}

export interface DocumentVersion {
  id: string;
  documentTypeId: string;
  version: number;
  status: string;
  fileName: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  value: string | null;
  expiresDay: Day | null;
  submittedAt: Date;
  reviewedByName: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
}

export interface DocumentVersionView {
  id: string;
  version: number;
  status: string;
  fileName: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  value: string | null;
  expiresOn: string | null;
  submittedAt: string;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

export interface ChecklistItem {
  type: RequiredDocumentType;
  status: RequirementStatus;
  satisfied: boolean;
  approved: DocumentVersionView | null;
  pending: DocumentVersionView | null;
  rejected: DocumentVersionView | null;
}

export function documentKind(raw: string): DocumentKind {
  return raw in DOCUMENT_KINDS ? (raw as DocumentKind) : 'FILE';
}

export function versionView(row: DocumentVersion): DocumentVersionView {
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    fileName: row.fileName,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    value: row.value,
    expiresOn: row.expiresDay === null ? null : dayToIso(row.expiresDay),
    submittedAt: row.submittedAt.toISOString(),
    reviewedByName: row.reviewedByName,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    reviewNote: row.reviewNote,
  };
}

/** Where a borrower stands on one required document. */
export function checklistItem(
  type: RequiredDocumentType,
  versions: readonly DocumentVersion[],
  todayDay: Day,
): ChecklistItem {
  const mine = versions.filter((v) => v.documentTypeId === type.id);
  const state = requirementState(mine, todayDay);
  return {
    type,
    status: state.status,
    satisfied: state.satisfied,
    approved: state.approved ? versionView(state.approved) : null,
    pending: state.pending ? versionView(state.pending) : null,
    rejected: state.rejected ? versionView(state.rejected) : null,
  };
}

export function borrowerView(item: ChecklistItem): BorrowerDocumentItem {
  return {
    typeId: item.type.id,
    name: item.type.name,
    description: item.type.description,
    kind: item.type.kind,
    requiresExpiry: item.type.requiresExpiry,
    providerName: item.type.providerName,
    status: item.status,
    satisfied: item.satisfied,
    approved: item.approved
      ? { fileName: item.approved.fileName, value: item.approved.value, expiresOn: item.approved.expiresOn }
      : null,
    pending: item.pending
      ? {
          fileName: item.pending.fileName,
          value: item.pending.value,
          expiresOn: item.pending.expiresOn,
          submittedAt: item.pending.submittedAt,
        }
      : null,
    rejected: item.rejected ? { reason: item.rejected.reviewNote } : null,
  };
}

export function outstandingDocuments(items: readonly ChecklistItem[]): ChecklistItem[] {
  return items.filter((item) => !item.satisfied);
}

/**
 * What only the borrower can move: documents not approved with nothing of
 * theirs waiting for review (never sent, not accepted, or expired). Applying
 * waits on these; documents merely being checked do not stop it.
 */
export function waitingOnBorrower(items: readonly ChecklistItem[]): ChecklistItem[] {
  return items.filter((item) => !item.satisfied && !item.pending);
}

/** "National ID (waiting for review), Trade licence (needed)". */
export function describeOutstanding(items: readonly ChecklistItem[]): string {
  return items
    .map((item) => `${item.type.name} (${REQUIREMENT_LABELS[item.status].toLowerCase()})`)
    .join(', ');
}

/** The approved documents a loan is granted on, recorded with it. */
export function snapshotOf(items: readonly ChecklistItem[]): DocumentSnapshotEntry[] {
  return items.flatMap((item) =>
    item.satisfied && item.approved
      ? [
          {
            documentId: item.approved.id,
            documentTypeId: item.type.id,
            name: item.type.name,
            scope: item.type.scope,
            version: item.approved.version,
            fileName: item.approved.fileName,
            sha256: item.approved.sha256,
            value: item.approved.value,
            expiresOn: item.approved.expiresOn,
            approvedBy: item.approved.reviewedByName,
            approvedAt: item.approved.reviewedAt,
          },
        ]
      : [],
  );
}

/**
 * Who may decide a document: bank documents only bank staff (no provider),
 * a provider's documents only that provider's own staff. Null when they may.
 */
export function reviewerScopeError(
  reviewerProviderId: string | null,
  documentProviderId: string | null,
): string | null {
  if (documentProviderId === null) {
    return reviewerProviderId ? 'Bank documents are reviewed by bank staff.' : null;
  }
  return reviewerProviderId === documentProviderId
    ? null
    : "Only the lending provider's own staff review this document.";
}
