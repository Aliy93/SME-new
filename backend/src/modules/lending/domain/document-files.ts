import {
  ACTIVE_NAME_MESSAGE,
  cleanBaseName,
  hasActiveExtension,
  safeUploadName,
  sniffUpload,
  UPLOAD_KINDS,
} from '#core/domain/uploads.js';
import { DOCUMENT_KINDS, type DocumentKind } from './document-kinds.js';

/**
 * Rules for borrower files (IDs, licences, statements) and payment receipts.
 * The type is decided by the file's magic number, never by its name or the
 * declared Content-Type (core/domain/uploads.ts), and only PDF, PNG and JPEG
 * are accepted.
 */

export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

export const DOCUMENT_FILE_TYPES: Record<string, { extension: string; label: string }> = {
  'application/pdf': { extension: 'pdf', label: 'PDF' },
  'image/png': { extension: 'png', label: 'PNG image' },
  'image/jpeg': { extension: 'jpg', label: 'JPEG image' },
};

export function sniffDocumentType(bytes: Uint8Array): string | null {
  const kind = sniffUpload(bytes);
  const mime = kind ? UPLOAD_KINDS[kind].mime : null;
  return mime && mime in DOCUMENT_FILE_TYPES ? mime : null;
}

/** Why a file cannot be stored as `kind`, or null when it can. */
export function documentFileProblem(
  bytes: Uint8Array,
  kind: DocumentKind = 'FILE',
  name?: string,
): string | null {
  if (name && hasActiveExtension(name)) return ACTIVE_NAME_MESSAGE;
  if (bytes.byteLength === 0) return 'The file is empty.';
  if (bytes.byteLength > MAX_DOCUMENT_BYTES) return 'The file is larger than 5 MB.';
  const mimeType = sniffDocumentType(bytes);
  const allowed: readonly string[] = DOCUMENT_KINDS[kind].mimeTypes;
  if (!mimeType || !allowed.includes(mimeType)) {
    return kind === 'IMAGE'
      ? 'This document must be a photo: a JPEG or PNG file.'
      : kind === 'PDF'
        ? 'This document must be a PDF file.'
        : 'Only PDF, PNG and JPEG files are accepted.';
  }
  return null;
}

/** A file name safe to show and to put in a Content-Disposition header. */
export const cleanFileName = (name: string): string => cleanBaseName(name);

/** The name kept for a stored file: the client's, with the extension of what it really is. */
export function storedFileName(name: string, bytes: Uint8Array): string {
  const kind = sniffUpload(bytes);
  return kind ? safeUploadName(name, kind) : cleanBaseName(name);
}

/** Names the store generates: a UUID and the sniffed extension. Anything else is refused. */
export const STORAGE_NAME = /^[0-9a-f-]{36}\.(pdf|png|jpg)$/;

export interface RequiredDocument {
  key: string;
  name: string;
  description?: string;
  type: DocumentKind;
}

/** Documents typed into a product before the document catalogue existed (legacy JSON). */
export function parseRequiredDocuments(raw: string | null | undefined): RequiredDocument[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (d): d is { key: string; name: string; description?: unknown; type?: unknown } =>
          !!d &&
          typeof (d as { key?: unknown }).key === 'string' &&
          typeof (d as { name?: unknown }).name === 'string',
      )
      .map((d) => ({
        key: d.key,
        name: d.name,
        description: typeof d.description === 'string' ? d.description : undefined,
        // Products saved before types existed asked for "photo or PDF".
        type:
          typeof d.type === 'string' && d.type in DOCUMENT_KINDS ? (d.type as DocumentKind) : 'FILE',
      }));
  } catch {
    return [];
  }
}
