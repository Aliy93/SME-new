import { Inject, Injectable } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { BORROWER_FILES, type BorrowerFiles } from '#modules/lending/kernel/application/ports/borrower-files.port.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { LoanBook } from './loan-book.service.js';
import {
  REPAYMENT_EVIDENCE,
  type EvidenceRecord,
  type RepaymentEvidenceRepository,
} from './ports/repayment-evidence.repository.js';

/** An upload whose request was never approved is removed after this long (longer than any request stays open). */
const KEEP_UNLINKED_MS = 30 * 86_400_000;

/**
 * Receipts and bank slips behind manual repayments. The file is uploaded with
 * the request, checked by its content like a borrower's documents, shown to the
 * checker, and linked to the repayment when it is approved.
 */
@Injectable()
export class RepaymentEvidence {
  constructor(
    @Inject(REPAYMENT_EVIDENCE) private readonly evidence: RepaymentEvidenceRepository,
    @Inject(BORROWER_FILES) private readonly files: BorrowerFiles,
    private readonly book: LoanBook,
    private readonly audit: LendingAuditTrail,
    private readonly access: StaffAccess,
  ) {}

  async upload(
    principal: Principal,
    loanId: string,
    file: { name: string; bytes: Uint8Array },
  ): Promise<EvidenceRecord> {
    const loan = await this.book.find(loanId);
    await this.access.assertRecord(principal, loan, 'Loan');
    const stored = await this.files.store(file.bytes, 'FILE', file.name);
    try {
      const record = await this.evidence.create({
        loanId,
        ...stored,
        uploadedById: principal.userId,
      });
      await this.audit.record({
        actorId: principal.userId,
        actorName: principal.username,
        action: 'REPAYMENT_RECEIPT_UPLOADED',
        entity: 'Loan',
        entityId: loanId,
        details: { evidenceId: record.id, sha256: record.sha256, sizeBytes: record.sizeBytes },
      });
      return record;
    } catch (error) {
      // Nothing points at the file; do not leave it on disk.
      await this.files.discard(stored.storageName);
      throw error;
    }
  }

  /** An upload for this loan that no repayment uses yet. */
  async unused(id: string, loanId: string): Promise<EvidenceRecord> {
    const record = await this.evidence.find(id);
    if (record?.loanId !== loanId) throw new ApiError(404, 'The receipt was not found.', 'evidenceId');
    if (record.repaymentId) throw new ApiError(409, 'This receipt belongs to another repayment.', 'evidenceId');
    return record;
  }

  find(id: string): Promise<EvidenceRecord | null> {
    return this.evidence.find(id);
  }

  forRepayments(ids: readonly string[]): Promise<Map<string, EvidenceRecord>> {
    return this.evidence.forRepayments(ids);
  }

  /** In the transaction that posts the repayment. */
  async link(id: string, repaymentId: string): Promise<void> {
    if (!(await this.evidence.link(id, repaymentId))) {
      throw new ApiError(409, 'This receipt belongs to another repayment.', 'evidenceId');
    }
  }

  async read(principal: Principal, id: string): Promise<{ record: EvidenceRecord; bytes: Uint8Array }> {
    const record = await this.evidence.find(id);
    if (!record) throw new ApiError(404, 'The receipt was not found.');
    const loan = await this.book.find(record.loanId);
    await this.access.assertRecord(principal, loan, 'Receipt');
    const bytes = await this.files.read(record.storageName);
    if (!bytes) throw new ApiError(404, 'The receipt’s file is no longer stored.');
    return { record, bytes };
  }

  /** Removes uploads whose request was rejected, withdrawn or never sent. */
  async purgeUnlinked(now = new Date()): Promise<number> {
    const stale = await this.evidence.unlinkedBefore(new Date(now.getTime() - KEEP_UNLINKED_MS), 200);
    for (const record of stale) {
      await this.evidence.remove(record.id);
      await this.files.discard(record.storageName);
    }
    return stale.length;
  }
}
