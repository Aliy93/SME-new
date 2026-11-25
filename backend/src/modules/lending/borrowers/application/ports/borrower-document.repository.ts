import type { Day } from '#modules/lending/domain/business-date.js';
import type { DocumentVersion, RequiredDocumentType } from '#modules/lending/borrowers/domain/document-checklist.js';

export interface StoredDocument extends DocumentVersion {
  borrowerId: string;
  providerId: string | null;
  mimeType: string | null;
  storageName: string | null;
}

export interface NewDocumentVersion {
  borrowerId: string;
  documentTypeId: string;
  providerId: string | null;
  version: number;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  sha256: string | null;
  storageName: string | null;
  value: string | null;
  expiresDay: Day | null;
}

export interface ReviewQueueFilter {
  status?: string;
  /** Provider scope: that provider's documents only. */
  providerId?: string | null;
  /** Branch scope: documents of those branches' borrowers only. */
  branches?: readonly string[] | null;
  /** For platform staff: 'bank', 'providers' or 'all'. */
  owner?: 'bank' | 'providers' | 'all';
  search?: string;
}

/** The same file, sent for another borrower. */
export interface SameFile {
  id: string;
  borrower: { id: string; fullName: string | null; phoneNumber: string };
  branchCode: string | null;
  typeName: string;
}

export interface QueueDocument extends StoredDocument {
  borrower: { id: string; fullName: string | null; phoneNumber: string };
  typeName: string;
  providerName: string | null;
  /** The borrower already has an approved version of this type. */
  replacesApproved: boolean;
}

/** Borrower document versions, and the document types they answer. */
export interface BorrowerDocumentRepository {
  /** Active document types, by scope or ids, with their provider names. */
  activeTypes(filter: { scope?: 'GLOBAL'; ids?: readonly string[] }): Promise<RequiredDocumentType[]>;
  type(id: string): Promise<(RequiredDocumentType & { status: string }) | null>;
  /** Live versions (pending, approved, rejected) of these types. */
  liveVersions(borrowerId: string, typeIds: readonly string[]): Promise<DocumentVersion[]>;
  /** Provider document types the borrower has sent a live version of. */
  sentProviderTypeIds(borrowerId: string): Promise<string[]>;
  /** Pending and approved versions of a type (to refuse a duplicate submission). */
  current(
    borrowerId: string,
    typeId: string,
  ): Promise<Array<{ status: string; sha256: string | null; value: string | null; expiresDay: Day | null }>>;
  lastVersion(borrowerId: string, typeId: string): Promise<number>;
  /** Withdraws pending versions; returns how many. */
  withdrawPending(borrowerId: string, typeId: string): Promise<number>;
  insert(version: NewDocumentVersion): Promise<{ id: string; version: number }>;
  find(id: string): Promise<(StoredDocument & { typeName: string; requiresExpiry: boolean; borrowerPhone: string }) | null>;
  /** Claims a pending version for a decision; false when it is no longer pending. */
  decide(
    id: string,
    decision: {
      status: 'APPROVED' | 'REJECTED';
      reviewerId: string;
      reviewerName: string;
      note: string | null;
      expiresDay: Day | null;
    },
  ): Promise<boolean>;
  status(id: string): Promise<string | null>;
  /** Marks older approved versions superseded; returns how many. */
  supersedeApproved(borrowerId: string, typeId: string, exceptId: string): Promise<number>;
  history(borrowerId: string, typeId: string): Promise<StoredDocument[]>;
  sameFileElsewhere(
    sha256: string,
    borrowerId: string,
  ): Promise<SameFile[]>;
  /** Active products of the provider listing the type. */
  askedForByAProduct(typeId: string, providerId: string): Promise<boolean>;
  /** The borrower applied to, or sent a document to, the provider. */
  knownToProvider(borrowerId: string, providerId: string): Promise<boolean>;
  /** Review queue: borrowers with matching documents, one page of borrowers. */
  queue(filter: ReviewQueueFilter, page: number, pageSize: number): Promise<{ documents: QueueDocument[]; totalBorrowers: number }>;
  /** Documents of a borrower a reviewer may see (provider scope: own and the bank's). */
  ofBorrower(borrowerId: string, providerScope: string | null): Promise<QueueDocument[]>;
  /** Approved documents expiring on a day, with no renewal waiting. */
  expiringOn(day: Day): Promise<Array<{ borrowerId: string; providerId: string | null; typeName: string; phoneNumber: string; expiresDay: Day }>>;
}

export const BORROWER_DOCUMENTS = Symbol('BorrowerDocumentRepository');
