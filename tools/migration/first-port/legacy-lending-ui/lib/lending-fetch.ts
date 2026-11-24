import { CSRF_COOKIE, CSRF_HEADER } from '@/infrastructure/api/api-fetch';

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}

interface Envelope {
  success: boolean;
  data?: unknown;
  error?: { code?: string; message?: string; details?: unknown };
  correlationId?: string;
}

function isEnvelope(value: unknown): value is Envelope {
  return (
    typeof value === 'object' && value !== null && typeof (value as Envelope).success === 'boolean'
  );
}

/** AppCore's error envelope in the shape the lending screens read: `{ error, field, issues }`. */
export function toLendingError(envelope: Envelope): Record<string, unknown> {
  const out: Record<string, unknown> = {
    error: envelope.error?.message ?? 'The request failed.',
    code: envelope.error?.code,
  };
  const details = envelope.error?.details;
  if (Array.isArray(details)) {
    const issues = details as Array<{ field?: string; message?: string }>;
    out.field = issues[0]?.field || undefined;
    out.issues = issues.map((d) => ({ path: d.field ?? '', message: d.message ?? '' }));
  } else if (details && typeof details === 'object') {
    Object.assign(out, details);
  }
  if (envelope.correlationId) out.reference = envelope.correlationId;
  return out;
}

/**
 * `fetch` for the lending screens' calls to the BFF (`/api/admin/*`, `/api/app/*`).
 *
 * The BFF answers with AppCore's envelope; the lending screens were written
 * against the plain JSON underneath it (`data` on success, `{ error, field }`
 * on failure). This sends the CSRF token AppCore requires on state changes,
 * and hands the screen the JSON it expects. Downloads pass through untouched.
 */
export async function lendingFetch(
  input: string | URL | Request,
  init: RequestInit = {},
): Promise<Response> {
  const method = (init.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const headers = new Headers(init.headers);
  headers.set('x-requested-with', 'appcore');
  headers.set('accept', 'application/json');
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf) headers.set(CSRF_HEADER, csrf);
  }
  const res = await fetch(input, { ...init, headers, credentials: 'same-origin' });
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) return res;

  const body: unknown = await res
    .clone()
    .json()
    .catch(() => null);
  if (!isEnvelope(body)) return res;
  const plain = body.success ? (body.data ?? null) : toLendingError(body);
  return new Response(JSON.stringify(plain), {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}
