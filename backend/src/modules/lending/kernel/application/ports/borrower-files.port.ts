import type { DocumentKind } from '#modules/lending/domain/document-kinds.js';

export interface StoredFile {
  /** The name to show: the client's, made safe, with the extension of what the file really is. */
  fileName: string;
  storageName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * Borrower files, kept outside the web root under names the store generates
 * and served only through authenticated routes. Content is checked against
 * the document kind (domain/document-files.ts) before anything is written.
 */
export interface BorrowerFiles {
  /** Throws a 400 error when the content or the client's name is not acceptable for `kind`. */
  store(bytes: Uint8Array, kind: DocumentKind, name: string): Promise<StoredFile>;
  /** The file, or null when the name is not one the store generated or it is gone. */
  read(storageName: string): Promise<Uint8Array | null>;
  /** Removes a stored file nothing points at any more (never throws). */
  discard(storageName: string): Promise<void>;
}

export const BORROWER_FILES = Symbol('BorrowerFiles');
