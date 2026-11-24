/**
 * What adopting an existing SME Lending database reads and writes: borrower
 * phone history, the move of products onto the document catalogue, and the
 * move of SME's own staff accounts to AppCore users.
 */

export interface LegacyStaff {
  id: string;
  fullName: string;
  email: string;
  phoneNumber: string;
  passwordHash: string;
  passwordChangeRequired: boolean;
  status: string;
  providerId: string | null;
  lastLoginAt: Date | null;
  updatedAt: Date;
  role: { name: string; description: string | null; permissions: string };
}

export interface CatalogueType {
  id: string;
  kind: string;
  providerId: string | null;
}

export interface LegacyUpload {
  key: string;
  file: { fileName: string; mimeType: string; sizeBytes: number; sha256: string; storageName: string } | null;
  value: string | null;
  at: Date;
}

export interface StaffMove {
  legacy: LegacyStaff;
  /** The AppCore account with the same e-mail, joined instead of creating one. */
  existingUserId: string | null;
  username: string;
  roleId: string;
  marker: string;
  actor: string;
}

export interface AdoptionStore {
  // ── Borrower phones ──
  borrowers(): Promise<Array<{ id: string; phoneNumber: string }>>;
  phoneOwner(phoneNumber: string): Promise<string | null>;
  recordRegistrationPhone(borrowerId: string, phoneNumber: string): Promise<void>;

  // ── Documents ──
  productsWithDocuments(): Promise<
    Array<{ id: string; providerId: string; name: string; requiredDocuments: string; documentTypeIds: string }>
  >;
  providerDocumentType(providerId: string, name: string): Promise<CatalogueType | null>;
  createProviderDocumentType(input: {
    providerId: string;
    name: string;
    description: string;
    kind: string;
    actor: string;
  }): Promise<CatalogueType>;
  setProductDocumentTypes(productId: string, ids: readonly string[]): Promise<void>;
  waitingApplications(): Promise<Array<{ borrowerId: string; productId: string; uploads: LegacyUpload[] }>>;
  borrowerHasDocument(borrowerId: string, documentTypeId: string): Promise<boolean>;
  queueBorrowerDocument(borrowerId: string, type: CatalogueType, upload: LegacyUpload): Promise<void>;

  /** SME change requests nobody decided: they are not carried into AppCore's approval queue. */
  pendingLegacyChanges(): Promise<number>;

  // ── Staff ──
  legacyStaff(): Promise<LegacyStaff[]>;
  userMovedFrom(marker: string): Promise<boolean>;
  userByEmail(email: string): Promise<{ id: string; username: string } | null>;
  usernameTaken(username: string): Promise<boolean>;
  roleId(code: string): Promise<string | null>;
  /** Null when a permission code is not in the catalogue yet. */
  createRole(input: {
    code: string;
    name: string;
    description: string | null;
    permissionCodes: readonly string[];
    actor: string;
  }): Promise<string | null>;
  /** One transaction: the user, its role, its provider scope, and every staff reference re-pointed. */
  moveStaff(move: StaffMove): Promise<void>;
}

export const ADOPTION_STORE = Symbol('AdoptionStore');
