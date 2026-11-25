/** The receipt or bank slip behind a manual repayment. */
export interface EvidenceRecord {
  id: string;
  loanId: string;
  repaymentId: string | null;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageName: string;
  uploadedById: string;
  uploadedAt: Date;
}

export interface RepaymentEvidenceRepository {
  create(evidence: Omit<EvidenceRecord, 'id' | 'repaymentId' | 'uploadedAt'>): Promise<EvidenceRecord>;
  find(id: string): Promise<EvidenceRecord | null>;
  /** The evidence of each of these repayments. */
  forRepayments(repaymentIds: readonly string[]): Promise<Map<string, EvidenceRecord>>;
  /** Links an upload to the repayment it proves; false when it is linked already. */
  link(id: string, repaymentId: string): Promise<boolean>;
  /** Uploads never linked to a repayment, older than `before`. */
  unlinkedBefore(before: Date, limit: number): Promise<EvidenceRecord[]>;
  remove(id: string): Promise<void>;
}

export const REPAYMENT_EVIDENCE = Symbol('RepaymentEvidenceRepository');
