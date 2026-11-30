import { Inject, Injectable } from '@nestjs/common';
import { EVENT_BUS, type EventBus } from '#core/application/ports/event-bus.port.js';
import {
  RETRY_DEADLOCKS,
  TRANSACTION_MANAGER,
  type TransactionManager,
} from '#core/application/ports/transaction.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { dayToIso, formatDay, formatDayEthiopic, today, type Day } from '#modules/lending/domain/business-date.js';
import { MAX_ANSWER_LENGTH } from '#modules/lending/domain/document-kinds.js';
import {
  parseExpiry,
  type DocumentSnapshotEntry,
} from '#modules/lending/domain/document-requirements.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { lockNames } from '#modules/lending/domain/locks.js';
import type { Cents } from '#modules/lending/domain/money.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingEvents, type DocumentApprovedEvent } from '#modules/lending/kernel/application/lending-events.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  BORROWER_FILES,
  type BorrowerFiles,
  type StoredFile,
} from '#modules/lending/kernel/application/ports/borrower-files.port.js';
import {
  BORROWER_NOTIFIER,
  type BorrowerNotifier,
} from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';
import {
  LENDING_LOCKS,
  type LendingLocks,
} from '#modules/lending/kernel/application/ports/lending-locks.port.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { StaffNames } from '#modules/lending/kernel/application/staff-names.js';
import { providerScopeOf } from '#modules/lending/kernel/application/staff-scope.js';
import {
  askedBy,
  checklistItem,
  describeOutstanding,
  documentKind,
  outstandingDocuments,
  reviewerScopeError,
  snapshotOf,
  type ChecklistItem,
  type RequiredDocumentType,
} from '../domain/document-checklist.js';
import {
  BORROWER_DOCUMENTS,
  type BorrowerDocumentRepository,
  type QueueDocument,
  type ReviewQueueFilter,
} from './ports/borrower-document.repository.js';

export interface ProductDocumentNeeds {
  id: string;
  providerId: string;
  documentTypeIds: readonly string[];
  /** The most the product lends: a type with an amount limit is asked only above it. */
  maxAmount: Cents;
}

/** A queue row, flagged when it has waited longer than the review-time target. */
export type QueueRow = QueueDocument & { overdue: boolean };

/** What the review queue may be narrowed to, besides status, owner and search. */
export type QueueOnly = 'overdue' | 'loanWaiting';

const HOUR_MS = 3_600_000;
/** The approval message names the documents approved within this window. */
const APPROVED_TOGETHER_MS = 24 * HOUR_MS;

export interface DocumentSubmission {
  documentTypeId: string;
  file: { bytes: Uint8Array; name: string } | null;
  value: string | null;
  expiresOn: string | null;
}

/**
 * Borrower documents: what each product asks of a borrower, their uploads
 * (each a new version, the approved one staying in effect until a replacement
 * is approved), and the review — bank documents by bank staff, a provider's
 * by that provider's staff.
 */
@Injectable()
export class BorrowerDocuments {
  constructor(
    @Inject(BORROWER_DOCUMENTS) private readonly documents: BorrowerDocumentRepository,
    @Inject(BORROWER_FILES) private readonly files: BorrowerFiles,
    @Inject(BORROWER_NOTIFIER) private readonly notifier: BorrowerNotifier,
    @Inject(LENDING_LOCKS) private readonly locks: LendingLocks,
    @Inject(TRANSACTION_MANAGER) private readonly tx: TransactionManager,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
    private readonly staffNames: StaffNames,
    private readonly access: StaffAccess,
    @Inject(EVENT_BUS) private readonly events: EventBus,
  ) {}

  // ── Checklists ────────────────────────────────────────────────────────────

  /**
   * What each product asks of this borrower and where they stand: the bank's
   * documents, then the product's own in the order it lists them.
   */
  async productChecklists(
    borrowerId: string,
    products: readonly ProductDocumentNeeds[],
    todayDay: Day = today(),
  ): Promise<Map<string, ChecklistItem[]>> {
    const ownIds = [...new Set(products.flatMap((p) => p.documentTypeIds))];
    const [global, own] = await Promise.all([
      this.documents.activeTypes({ scope: 'GLOBAL' }),
      this.documents.activeTypes({ ids: ownIds }),
    ]);
    const ownById = new Map(own.filter((t) => t.scope === 'PRODUCT').map((t) => [t.id, t]));
    const versions = await this.documents.liveVersions(borrowerId, [
      ...global.map((t) => t.id),
      ...ownById.keys(),
    ]);
    const result = new Map<string, ChecklistItem[]>();
    for (const product of products) {
      const types: RequiredDocumentType[] = [
        ...global,
        ...product.documentTypeIds.flatMap((id) => {
          const type = ownById.get(id);
          // A type is only ever asked for by its own provider's products.
          return type && type.providerId === product.providerId ? [type] : [];
        }),
      ].filter((type) => askedBy(type, product.maxAmount));
      result.set(product.id, types.map((type) => checklistItem(type, versions, todayDay)));
    }
    return result;
  }

  async productChecklist(borrowerId: string, product: ProductDocumentNeeds): Promise<ChecklistItem[]> {
    return (await this.productChecklists(borrowerId, [product])).get(product.id) ?? [];
  }

  /**
   * Refuses unless every document the product asks for is approved and in
   * date; returns what to record as the documents the loan was granted on.
   * Call inside the transaction that creates the loan.
   */
  async requireApproved(
    borrowerId: string,
    product: ProductDocumentNeeds,
    audience: 'BORROWER' | 'REVIEWER',
  ): Promise<DocumentSnapshotEntry[]> {
    const items = await this.productChecklist(borrowerId, product);
    const missing = outstandingDocuments(items);
    if (missing.length) {
      throw new ApiError(
        409,
        audience === 'BORROWER'
          ? `Your documents need to be approved before you can apply: ${describeOutstanding(missing)}.`
          : `The borrower's documents are not all approved: ${describeOutstanding(missing)}.`,
      );
    }
    return snapshotOf(items);
  }

  /**
   * Under Profile → My documents: every bank document asked of everyone, the
   * bank's larger-loan documents once sent, and every provider document the
   * borrower has sent.
   */
  async profileChecklist(borrowerId: string): Promise<ChecklistItem[]> {
    const sent = await this.documents.sentTypeIds(borrowerId);
    const [global, own] = await Promise.all([
      this.documents.activeTypes({ scope: 'GLOBAL' }),
      this.documents.activeTypes({ ids: sent }),
    ]);
    const types = [
      ...global.filter((t) => t.askAboveAmount === null || sent.includes(t.id)),
      ...own.filter((t) => t.scope === 'PRODUCT'),
    ];
    const versions = await this.documents.liveVersions(borrowerId, types.map((t) => t.id));
    const todayDay = today();
    return types.map((type) => checklistItem(type, versions, todayDay));
  }

  // ── Borrower uploads ──────────────────────────────────────────────────────

  /**
   * A borrower provides a document, or a new version of one. It waits for
   * review; an approved version stays in effect until the new one is approved,
   * and an earlier version still waiting is withdrawn in its favour.
   */
  async submit(
    borrower: { id: string; phoneNumber: string },
    input: DocumentSubmission,
  ): Promise<{ id: string; version: number; replacesApproved: boolean }> {
    const type = await this.documents.type(input.documentTypeId);
    if (!type || type.status !== 'ACTIVE') {
      throw new ApiError(404, 'This document is not requested.', 'documentTypeId');
    }
    if (
      type.scope === 'PRODUCT' &&
      !(type.providerId && (await this.documents.askedForByAProduct(type.id, type.providerId)))
    ) {
      throw new ApiError(400, 'No loan asks for this document at the moment.', 'documentTypeId');
    }

    const expiry = parseExpiry(input.expiresOn, today(), type.requiresExpiry);
    if (!expiry.ok) throw new ApiError(400, expiry.error, 'expiresOn');
    const kind = documentKind(type.kind);

    let stored: StoredFile | null = null;
    let value: string | null = null;
    if (kind === 'TEXT') {
      if (input.file) throw new ApiError(400, `${type.name} is typed in, not uploaded.`, 'file');
      value = (input.value ?? '').trim();
      if (!value) throw new ApiError(400, `Enter your ${type.name}.`, 'value');
      if (value.length > MAX_ANSWER_LENGTH) {
        throw new ApiError(400, `Keep it under ${MAX_ANSWER_LENGTH} characters.`, 'value');
      }
    } else {
      if (!input.file) throw new ApiError(400, `Upload ${type.name} as a file.`, 'file');
      stored = await this.files.store(input.file.bytes, kind, input.file.name);
    }

    try {
      return await this.tx.run(async () => {
        await this.locks.acquire(lockNames.documents(borrower.id));
        const current = await this.documents.current(borrower.id, type.id);
        const same = current.find(
          (c) => (stored ? c.sha256 === stored.sha256 : c.value === value) && c.expiresDay === expiry.day,
        );
        if (same) {
          throw new ApiError(
            409,
            same.status === 'PENDING'
              ? 'This document is already waiting for review.'
              : 'This is the document already approved — nothing has changed.',
            kind === 'TEXT' ? 'value' : 'file',
          );
        }
        const replacesApproved = current.some((c) => c.status === 'APPROVED');
        const last = await this.documents.lastVersion(borrower.id, type.id);
        const withdrawn = await this.documents.withdrawPending(borrower.id, type.id);
        const created = await this.documents.insert({
          borrowerId: borrower.id,
          documentTypeId: type.id,
          providerId: type.providerId,
          version: last + 1,
          fileName: stored?.fileName ?? null,
          mimeType: stored?.mimeType ?? null,
          sizeBytes: stored?.sizeBytes ?? null,
          sha256: stored?.sha256 ?? null,
          storageName: stored?.storageName ?? null,
          value,
          expiresDay: expiry.day,
        });
        this.audit.recordOnCommit({
          actorId: borrower.phoneNumber,
          actorType: 'BORROWER',
          action: replacesApproved ? 'DOCUMENT_REPLACEMENT_SUBMITTED' : 'DOCUMENT_SUBMITTED',
          entity: 'Borrower',
          entityId: borrower.id,
          details: {
            documentId: created.id,
            documentType: type.name,
            version: created.version,
            // A typed value may be a tax number: its length is enough for the trail.
            ...(stored
              ? { sha256: stored.sha256, sizeBytes: stored.sizeBytes, mimeType: stored.mimeType }
              : { length: value?.length }),
            expiresOn: expiry.day === null ? null : dayToIso(expiry.day),
            withdrewPending: withdrawn,
          },
        });
        return { id: created.id, version: created.version, replacesApproved };
      }, RETRY_DEADLOCKS);
    } catch (error) {
      // Nothing points at the file any more; do not leave it on disk.
      if (stored) await this.files.discard(stored.storageName);
      throw error;
    }
  }

  // ── Staff: visibility and review ──────────────────────────────────────────

  /**
   * Bank staff see every document of their branches' borrowers. A provider's
   * staff see their own documents, and the bank's documents of borrowers they
   * deal with — never another provider's.
   */
  async canView(principal: Principal, doc: { borrowerId: string; providerId: string | null }): Promise<boolean> {
    if (!(await this.access.seesBorrower(principal, doc.borrowerId))) return false;
    const scope = providerScopeOf(principal);
    if (!scope) return true;
    if (doc.providerId) return doc.providerId === scope;
    return this.documents.knownToProvider(doc.borrowerId, scope);
  }

  /** A provider's staff see a borrower once they applied to it or sent it a document. */
  knownToProvider(borrowerId: string, providerId: string): Promise<boolean> {
    return this.documents.knownToProvider(borrowerId, providerId);
  }

  /**
   * The review queue in the reviewer's scope. `only: 'overdue'` keeps what has
   * waited longer than the review-time target; `only: 'loanWaiting'` keeps
   * borrowers whose application waits for these documents.
   */
  async queue(
    principal: Principal,
    filter: Omit<ReviewQueueFilter, 'providerId' | 'branches' | 'sentBefore' | 'loanWaiting'> & { only?: QueueOnly },
    page: number,
    pageSize: number,
  ): Promise<{ documents: QueueRow[]; totalBorrowers: number }> {
    const { only, ...rest } = filter;
    const cutoff = await this.reviewCutoff();
    // With no target set, nothing is late.
    if (only === 'overdue' && !cutoff) return { documents: [], totalBorrowers: 0 };
    const found = await this.documents.queue(
      {
        ...rest,
        ...(only === 'overdue' ? { status: 'PENDING', sentBefore: cutoff } : {}),
        ...(only === 'loanWaiting' ? { loanWaiting: true } : {}),
        ...(await this.access.scopeOf(principal)),
      },
      page,
      pageSize,
    );
    return {
      totalBorrowers: found.totalBorrowers,
      documents: found.documents.map((d) => ({
        ...d,
        overdue: d.status === 'PENDING' && cutoff !== null && d.submittedAt < cutoff,
      })),
    };
  }

  /** Documents sent before this have waited longer than the review-time target; null when there is none. */
  async reviewCutoff(now: Date = new Date()): Promise<Date | null> {
    const hours = await this.settings.documentReviewHours();
    return hours > 0 ? new Date(now.getTime() - hours * HOUR_MS) : null;
  }

  async ofBorrower(principal: Principal, borrowerId: string) {
    await this.access.assertBorrower(principal, borrowerId);
    return this.documents.ofBorrower(borrowerId, providerScopeOf(principal));
  }

  async detail(principal: Principal, id: string) {
    const doc = await this.documents.find(id);
    if (!doc || !(await this.canView(principal, doc))) throw new ApiError(404, 'Document not found.');
    const [type, history, sameFile, branches] = await Promise.all([
      this.documents.type(doc.documentTypeId),
      this.documents.history(doc.borrowerId, doc.documentTypeId),
      // The same file under another borrower is worth a second look before approving.
      doc.sha256 ? this.documents.sameFileElsewhere(doc.sha256, doc.borrowerId) : Promise.resolve([]),
      this.access.branchesOf(principal),
    ]);
    // Of a borrower of another branch a reviewer learns only that there is one.
    const duplicates = sameFile.filter(
      (d) => !branches || (d.branchCode !== null && branches.includes(d.branchCode)),
    );
    const open = doc.status === 'PENDING';
    const scopeNote = open ? reviewerScopeError(providerScopeOf(principal), doc.providerId) : null;
    return { doc, type, history, duplicates, duplicatesElsewhere: sameFile.length - duplicates.length, scopeNote };
  }

  async file(principal: Principal, id: string) {
    const doc = await this.documents.find(id);
    if (!doc?.storageName || !doc.mimeType || !(await this.canView(principal, doc))) {
      throw new ApiError(404, 'Document not found.');
    }
    const bytes = await this.files.read(doc.storageName);
    if (!bytes) throw new ApiError(404, 'Document not found.');
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'DOCUMENT_VIEWED',
      entity: 'Borrower',
      entityId: doc.borrowerId,
      details: { documentId: doc.id, documentType: doc.typeName, version: doc.version },
    });
    return { bytes, mimeType: doc.mimeType, fileName: doc.fileName ?? 'document' };
  }

  /**
   * A reviewer's decision. The borrower is the maker and the reviewer the
   * checker. The reviewer has the document in front of them and may correct
   * the expiry date typed.
   */
  async review(
    principal: Principal,
    id: string,
    decision: 'APPROVE' | 'REJECT',
    input: { note: string | null; expiresOn: string | null },
  ): Promise<void> {
    const doc = await this.documents.find(id);
    if (!doc || !(await this.canView(principal, doc))) throw new ApiError(404, 'Document not found.');
    const scopeError = reviewerScopeError(providerScopeOf(principal), doc.providerId);
    if (scopeError) throw new ApiError(403, scopeError);

    const note = input.note?.trim() || null;
    if (decision === 'REJECT' && (!note || note.length < 5)) {
      throw new ApiError(400, 'Tell the borrower why it was not accepted.', 'note');
    }
    let expiresDay = doc.expiresDay;
    if (decision === 'APPROVE' && doc.requiresExpiry) {
      const typed = input.expiresOn?.trim() || (doc.expiresDay !== null ? dayToIso(doc.expiresDay) : '');
      const parsed = parseExpiry(typed, today(), true);
      if (!parsed.ok) throw new ApiError(400, parsed.error, 'expiresOn');
      expiresDay = parsed.day;
    }

    const approve = decision === 'APPROVE';
    const reviewerName = await this.staffNames.of(principal);
    await this.tx.run(async () => {
      await this.locks.acquire(lockNames.documents(doc.borrowerId));
      const claimed = await this.documents.decide(id, {
        status: approve ? 'APPROVED' : 'REJECTED',
        reviewerId: principal.userId,
        reviewerName,
        note,
        expiresDay,
      });
      if (!claimed) {
        throw new ApiError(
          409,
          (await this.documents.status(id)) === 'WITHDRAWN'
            ? 'The borrower has since sent a newer version. Review that one instead.'
            : 'This document has already been reviewed.',
        );
      }
      const superseded = approve
        ? await this.documents.supersedeApproved(doc.borrowerId, doc.documentTypeId, id)
        : 0;
      this.audit.recordOnCommit({
        actorId: principal.userId,
        actorName: reviewerName,
        action: approve ? 'DOCUMENT_APPROVED' : 'DOCUMENT_REJECTED',
        entity: 'Borrower',
        entityId: doc.borrowerId,
        details: {
          documentId: id,
          documentType: doc.typeName,
          version: doc.version,
          note,
          expiresOn: expiresDay === null ? null : dayToIso(expiresDay),
          supersededVersions: superseded,
        },
      });
    }, RETRY_DEADLOCKS);

    if (!approve) {
      // The borrower has something to do: they hear at once.
      void this.notifier.notify({
        phone: doc.borrowerPhone,
        template: 'DOCUMENT_REJECTED',
        vars: { document: doc.typeName, reason: note ?? '' },
        entity: 'Borrower',
        entityId: doc.borrowerId,
        providerId: doc.providerId ?? undefined,
      });
      if (!(await this.documents.hasWaitingApplication(doc.borrowerId))) await this.announceApprovals(doc);
      return;
    }
    // Asked first: an application moving on changes the answer.
    const loanWaiting = await this.documents.hasWaitingApplication(doc.borrowerId);
    // Applications waiting for these documents move on now, and tell the borrower themselves.
    await this.events.publish<DocumentApprovedEvent>({
      name: LendingEvents.DocumentApproved,
      payload: { borrowerId: doc.borrowerId, documentId: id },
      actorId: principal.userId,
    });
    if (!loanWaiting) await this.announceApprovals(doc);
  }

  /**
   * Once nothing of the borrower's waits for review, one message names the
   * documents approved since the last such message (within a day), instead of
   * one message per document.
   */
  private async announceApprovals(doc: {
    borrowerId: string;
    borrowerPhone: string;
    providerId: string | null;
  }): Promise<void> {
    const [stillWaiting, lastSent] = await Promise.all([
      this.documents.pendingCount(doc.borrowerId),
      this.documents.lastMessageAt(doc.borrowerPhone, 'DOCUMENT_APPROVED'),
    ]);
    if (stillWaiting > 0) return;
    const dayAgo = new Date(Date.now() - APPROVED_TOGETHER_MS);
    const names = await this.documents.approvedNamesSince(
      doc.borrowerId,
      lastSent && lastSent > dayAgo ? lastSent : dayAgo,
    );
    if (!names.length) return;
    void this.notifier.notify({
      phone: doc.borrowerPhone,
      template: 'DOCUMENT_APPROVED',
      vars: { document: names.join(', ') },
      entity: 'Borrower',
      entityId: doc.borrowerId,
      providerId: doc.providerId ?? undefined,
    });
  }

  /**
   * Texts borrowers whose approved document expires in the configured number
   * of days, unless a renewal is already waiting. Once per business day.
   */
  async sendExpiryReminders(day: Day): Promise<number> {
    const [daysBefore, enabled] = await Promise.all([
      this.settings.documentExpiryDays(),
      this.settings.notificationsEnabled(),
    ]);
    if (daysBefore <= 0 || !enabled) return 0;
    if (!(await this.notifier.isTemplateActive('DOCUMENT_EXPIRING'))) return 0;
    let sent = 0;
    for (const doc of await this.documents.expiringOn(day + daysBefore)) {
      const outcome = await this.notifier.notify({
        phone: doc.phoneNumber,
        template: 'DOCUMENT_EXPIRING',
        vars: { document: doc.typeName, expiryDate: formatDay(doc.expiresDay) },
        varsAm: { expiryDate: formatDayEthiopic(doc.expiresDay) },
        entity: 'Borrower',
        entityId: doc.borrowerId,
        providerId: doc.providerId ?? undefined,
      });
      if (outcome === 'SENT') sent += 1;
    }
    return sent;
  }
}
