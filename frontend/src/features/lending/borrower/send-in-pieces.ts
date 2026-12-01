import { apiFetch } from '@/infrastructure/api/api-fetch';
import type { ApiSchemas } from '@/shared/api';
import { ApiClientError } from '@/shared/errors/api-client-error';

type Started = ApiSchemas['LendingUploadStarted'];

/** Tries per piece: a mobile connection drops now and then. */
const TRIES = 3;

/** Base64 of some bytes, in slices so a large file does not overflow the call stack. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const SLICE = 0x8000;
  for (let i = 0; i < bytes.length; i += SLICE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + SLICE));
  }
  return btoa(binary);
}

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  // Only in a secure context (https, localhost); the server checks it when given.
  if (!globalThis.crypto?.subtle) return null;
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A connection that dropped, or a server that could not answer: worth another try. */
const passing = (error: unknown) =>
  error instanceof ApiClientError && (error.status === 0 || error.status >= 500);

/**
 * Sends a file in pieces the server sizes (about 190 KB each, so no request
 * is large enough for a network on the way to drop it), one after another,
 * trying a piece again when the connection drops. Resolves to the upload's id,
 * which the document is then submitted with.
 */
export async function sendInPieces(
  file: File,
  onProgress: (fraction: number) => void = () => undefined,
): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const started = await apiFetch<Started>('/api/app/uploads', {
    method: 'POST',
    body: { fileName: file.name, size: bytes.byteLength, sha256: await sha256Hex(bytes) },
  });
  const { uploadId, partBytes, parts } = started.data;
  onProgress(0);
  for (let index = 0; index < parts; index++) {
    const content = bytesToBase64(bytes.subarray(index * partBytes, (index + 1) * partBytes));
    for (let attempt = 1; ; attempt++) {
      try {
        await apiFetch(`/api/app/uploads/${encodeURIComponent(uploadId)}/parts`, {
          method: 'POST',
          body: { index, content },
        });
        break;
      } catch (error) {
        if (attempt >= TRIES || !passing(error)) throw error;
      }
    }
    onProgress((index + 1) / parts);
  }
  return uploadId;
}
