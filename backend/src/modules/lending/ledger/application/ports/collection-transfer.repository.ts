import type { CollectionComponent } from '#modules/lending/domain/accounting/collections.js';
import type { Day } from '#modules/lending/domain/business-date.js';
import type { Cents } from '#modules/lending/domain/money.js';

export interface NewCollectionTransfer {
  providerId: string;
  component: CollectionComponent;
  amount: Cents;
  reference: string;
  referenceKey: string;
  fromAccount: string | null;
  toAccount: string | null;
  transferDay: Day;
  note: string | null;
  journalId: string;
  requestedBy: string;
  approvedBy: string;
}

export interface CollectionTransferRecord extends NewCollectionTransfer {
  id: string;
  providerName: string;
  status: 'POSTED' | 'REVERSED';
  journalNo: string;
  createdAt: Date;
  reversalJournalNo: string | null;
  reversalReason: string | null;
  reversedBy: string | null;
  reversedAt: Date | null;
}

export interface TransferFilter {
  providerId: string;
  component?: CollectionComponent;
  status?: 'POSTED' | 'REVERSED';
  from: Day;
  to: Day;
}

/** Transfers of collected income and tax out of the loan fund. Writes join the ambient transaction. */
export interface CollectionTransferRepository {
  create(transfer: NewCollectionTransfer): Promise<{ id: string }>;
  find(id: string): Promise<CollectionTransferRecord | null>;
  /** The standing transfer with this reference, if any. */
  findByReference(referenceKey: string): Promise<CollectionTransferRecord | null>;
  /** False when it is not standing any more. */
  markReversed(
    id: string,
    reversal: { journalNo: string; reason: string; by: string; at: Date; freedReferenceKey: string },
  ): Promise<boolean>;
  page(filter: TransferFilter, skip: number, take: number): Promise<{ rows: CollectionTransferRecord[]; total: number }>;
  /** What standing transfers add up to, per component. */
  standing(providerId: string): Promise<Map<CollectionComponent, Cents>>;
  /** Accounts used before, most recent first, so they need not be typed again. */
  recentAccounts(providerId: string): Promise<Array<{ component: CollectionComponent; fromAccount: string; toAccount: string }>>;
}

export const COLLECTION_TRANSFERS = Symbol('CollectionTransferRepository');
