/**
 * The CSRF token for the browser's state-changing BFF calls (X-CSRF-Token).
 *
 * The cookie holding it is httpOnly, so the page asks GET /api/csrf once and
 * keeps the answer in memory. A call refused with CSRF_FAILED (the token was
 * replaced: cookies cleared, the signing secret rotated) forgets it and is
 * sent once more with a fresh one (see apiFetch).
 */
export const CSRF_TOKEN_PATH = '/api/csrf';
export const CSRF_FAILED = 'CSRF_FAILED';

let pending: Promise<string | undefined> | null = null;

/** The current token, fetched on first use; undefined outside the browser or when it cannot be had. */
export function csrfToken(): Promise<string | undefined> {
  if (typeof window === 'undefined') return Promise.resolve(undefined);
  pending ??= fetchToken();
  return pending;
}

/** Drops the remembered token: the next call fetches a fresh one. */
export function forgetCsrfToken(): void {
  pending = null;
}

async function fetchToken(): Promise<string | undefined> {
  let token: string | undefined;
  try {
    const res = await fetch(CSRF_TOKEN_PATH, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'application/json', 'x-requested-with': 'appcore' },
    });
    const body = (await res.json().catch(() => null)) as { data?: { token?: unknown } } | null;
    if (res.ok && typeof body?.data?.token === 'string') token = body.data.token;
  } catch {
    // offline: the call it was for fails on its own
  }
  // Nothing to remember: the next call tries again.
  if (!token) pending = null;
  return token;
}
