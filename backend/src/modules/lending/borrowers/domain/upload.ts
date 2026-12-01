/**
 * Files sent in pieces. A bank's network in front of the server dropped
 * requests of about a megabyte and more without an answer, so a document over
 * roughly 750 KB (a third larger as base64) never arrived. In pieces of
 * 192 KiB — 256 KiB as base64, the size seen to pass — a document of up to
 * 5 MB arrives whatever sits on the way. Every request is a POST, which such
 * networks pass.
 *
 * Free of framework imports: the rules here are the ones the API applies.
 */

/** Bytes of one piece; the last one holds what is left. */
export const UPLOAD_PART_BYTES = 192 * 1024;

/** An unfinished upload is forgotten this long after it was started or last added to. */
export const UPLOAD_TTL_SECONDS = 30 * 60;

/**
 * Unfinished uploads a borrower may have at once. Starting another drops the
 * oldest, so nobody is ever blocked by uploads they abandoned, and nobody can
 * hold more than three files' worth (15 MB) in the store.
 */
export const MAX_OPEN_UPLOADS = 3;

/** What was announced when the upload was started. */
export interface UploadManifest {
  borrowerId: string;
  fileName: string;
  size: number;
  /** Hex SHA-256 of the whole file, when the app gave one; checked once it is put together. */
  sha256: string | null;
  parts: number;
  /** Epoch milliseconds: which upload is the oldest. */
  startedAt: number;
}

/** How many pieces a file of `size` bytes is sent in. */
export function uploadParts(size: number): number {
  return Math.ceil(size / UPLOAD_PART_BYTES);
}

/** The bytes piece `index` of a file of `size` bytes holds. */
export function partSize(size: number, index: number): number {
  const parts = uploadParts(size);
  return index < parts - 1 ? UPLOAD_PART_BYTES : size - UPLOAD_PART_BYTES * (parts - 1);
}

/** Base64 as the app sends it: padded, no line breaks, nothing else. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function isBase64(text: string): boolean {
  return BASE64.test(text);
}

/** The longest base64 text a piece can be. */
export const MAX_PART_BASE64 = Math.ceil(UPLOAD_PART_BYTES / 3) * 4;

export const SHA256_HEX = /^[0-9a-f]{64}$/i;
