import { ApiClientError } from '@/shared/errors/api-client-error';
import { isApiErrorResponse } from '@/shared/types';

export interface DownloadResult {
  fileName: string;
  /** Rows reported by export endpoints (x-export-rows). */
  rows?: number;
  truncated?: boolean;
}

function fileNameFrom(disposition: string | null, fallback: string): string {
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? '');
  if (star?.[1]) return decodeURIComponent(star[1]);
  return /filename="?([^";]+)"?/i.exec(disposition ?? '')?.[1] ?? fallback;
}

/** A failed file response as the error callers show (the standard envelope when there is one). */
async function failure(res: Response, message: string): Promise<ApiClientError> {
  const body: unknown = await res.json().catch(() => null);
  return isApiErrorResponse(body)
    ? ApiClientError.fromEnvelope(body, res.status, res.headers.get('retry-after'))
    : new ApiClientError({ code: 'UNKNOWN_ERROR', message, status: res.status });
}

const fileRequest = (signal?: AbortSignal): RequestInit => ({
  credentials: 'same-origin',
  headers: { 'x-requested-with': 'appcore', 'x-correlation-id': crypto.randomUUID() },
  cache: 'no-store',
  signal,
});

/**
 * Downloads a file from a BFF endpoint (same-origin, session cookie). API
 * errors come back as the standard envelope and are thrown as ApiClientError,
 * so callers show them like any other error.
 */
export async function downloadFromApi(
  path: string,
  query: URLSearchParams,
  fallbackName: string,
): Promise<DownloadResult> {
  const res = await fetch(`${path}?${query.toString()}`, fileRequest());
  if (!res.ok) throw await failure(res, 'The download failed.');
  const fileName = fileNameFrom(res.headers.get('content-disposition'), fallbackName);
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
  return {
    fileName,
    rows: Number(res.headers.get('x-export-rows') ?? '') || undefined,
    truncated: res.headers.get('x-export-truncated') === 'true',
  };
}

/**
 * A file from a BFF endpoint as an object URL, to show in the page. The blob
 * is given `type` — what the server found in the file's own bytes — never the
 * type a response claims, and callers pass only types the page may show (an
 * image cannot run script). The caller revokes the URL when done.
 */
export async function fileObjectUrl(
  path: string,
  type: string,
  signal?: AbortSignal,
): Promise<string> {
  return URL.createObjectURL(new Blob([await fileBytes(path, signal)], { type }));
}

/** A file from a BFF endpoint as bytes, for a viewer that draws it itself (a PDF). */
export async function fileBytes(
  path: string,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(path, fileRequest(signal));
  if (!res.ok) throw await failure(res, 'The file could not be loaded.');
  return new Uint8Array(await res.arrayBuffer());
}
