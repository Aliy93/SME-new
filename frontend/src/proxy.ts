import { NextResponse, type NextRequest } from 'next/server';
import { homePathFor } from '@/features/auth/home-path';
import { hasPermission } from '@/features/auth/permissions';
import { BORROWER_COOKIE } from '@/features/lending/api/borrower-cookie-name';
import { appConfig } from '@/infrastructure/config/app.config';
import type { NavItem } from '@/infrastructure/config/navigation';
import { env } from '@/infrastructure/config/env';
import { logger } from '@/infrastructure/logging/logger';
import {
  CSRF_COOKIE,
  CSRF_FORWARD_HEADER,
  csrfCookieOptions,
  isValidCsrfToken,
  issueCsrfToken,
  LEGACY_CSRF_COOKIE,
} from '@/infrastructure/security/csrf';
import { rateLimit } from '@/infrastructure/security/rate-limit';
import { buildCsp } from '@/infrastructure/security/security-headers';
import {
  chunkSessionCookie,
  decodeSession,
  encodeSession,
  readSessionCookie,
  sessionCookieNames,
  sessionCookieOptions,
  type CookieLike,
} from '@/features/auth/api/session-cookie';
import { sessionState, type AppCoreSessionData } from '@/features/auth/api/session-data';
import { needsRefresh, refreshSession } from '@/features/auth/api/session-refresh';

/**
 * The BFF edge (Next.js proxy, Node runtime). For every request it:
 *   1. assigns a correlation id (propagated to logs, backend and responses)
 *   2. sets a nonce-based Content-Security-Policy
 *   3. rate-limits authentication endpoints
 *   4. enforces idle timeout, refreshes backend tokens before expiry and
 *      forwards the refreshed session cookie to the current request
 *   5. redirects unauthenticated users away from protected routes
 *   6. issues the CSRF token cookie (httpOnly) and hands the token to the
 *      route handlers (GET /api/csrf gives it to the page's scripts)
 */
const PUBLIC_PREFIXES = [
  '/login',
  '/forgot-password',
  '/reset-password',
  '/api/auth',
  '/api/csrf',
  '/api/locale',
  '/api/ui-preferences',
  '/api/client-errors',
  '/forbidden',
  '/api/health',
  // Lending: borrowers sign in through the super app (their own session, checked by
  // the lending backend), and machines carry their own secret or signature.
  '/connect',
  '/home',
  '/products',
  '/loans',
  '/applications',
  '/me',
  '/api/app',
  '/api/cron',
  '/api/payment',
  '/api/payment-callback',
];
const RATE_LIMITED_PREFIXES = [
  '/api/auth/login',
  '/api/auth/mfa',
  '/api/auth/password',
  '/api/auth/callback',
];
const CORRELATION_ID = /^[A-Za-z0-9._:-]{8,64}$/;
const sessionMaxAge = appConfig.auth.sessionMaxAgeHours * 3600;

/** Permissions required by the deepest navigation item matching the path, if any. */
function requiredPermissionsFor(path: string): string[] | null {
  let match: { depth: number; permissions?: string[] } | null = null;
  const walk = (items: NavItem[]) => {
    for (const item of items) {
      if (item.href && (path === item.href || path.startsWith(`${item.href}/`))) {
        if (!match || item.href.length > match.depth)
          match = { depth: item.href.length, permissions: item.permissions };
      }
      if (item.children) walk(item.children);
    }
  };
  appConfig.navigation.forEach((s) => walk(s.items));
  const found = match as { permissions?: string[] } | null;
  return found?.permissions?.length ? found.permissions : null;
}

const isPublic = (path: string) =>
  PUBLIC_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
const isApi = (path: string) => path.startsWith('/api/');

function clientIp(req: NextRequest): string {
  return (
    req.headers.get('x-real-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    '127.0.0.1'
  );
}

function unauthorized(correlationId: string, code = 'UNAUTHENTICATED', status = 401): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: { code, message: 'Authentication is required.' },
      correlationId,
      timestamp: new Date().toISOString(),
    },
    { status, headers: { 'x-correlation-id': correlationId } },
  );
}

/** Sign-in attempts (password, MFA, reset, SSO callback) are limited per client IP. */
function authRateLimit(req: NextRequest, correlationId: string): NextResponse | null {
  const { pathname } = req.nextUrl;
  if (req.method !== 'POST' || !RATE_LIMITED_PREFIXES.some((p) => pathname.startsWith(p)))
    return null;
  const limit = rateLimit(`auth:${clientIp(req)}`, 20, 60);
  if (limit.allowed) return null;
  logger.warn({ correlationId, ip: clientIp(req), path: pathname }, 'Auth rate limit exceeded');
  return NextResponse.json(
    {
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again shortly.' },
      correlationId,
      timestamp: new Date().toISOString(),
    },
    {
      status: 429,
      headers: {
        'retry-after': String(limit.retryAfterSeconds),
        'x-correlation-id': correlationId,
      },
    },
  );
}

interface SessionOutcome {
  data: AppCoreSessionData | undefined;
  /** The refreshed session, chunked into cookies. */
  refreshedCookies: CookieLike[] | null;
  /** The session ended: its cookies are removed. */
  clearSession: boolean;
  endReason: 'idle' | 'expired' | null;
}

const ended = (endReason: 'idle' | 'expired'): SessionOutcome => ({
  data: undefined,
  refreshedCookies: null,
  clearSession: true,
  endReason,
});

/**
 * Idle timeout and proactive token refresh of the request's session. `force`
 * refreshes it however long the token still runs: the refresh re-reads the
 * person's rights, and finds out whether the backend ended the session.
 */
async function resolveSession(
  req: NextRequest,
  token: Awaited<ReturnType<typeof decodeSession>>,
  correlationId: string,
  secret: string,
  force = false,
): Promise<SessionOutcome> {
  const data = token?.appcore as AppCoreSessionData | undefined;
  const outcome: SessionOutcome = {
    data,
    refreshedCookies: null,
    clearSession: false,
    endReason: null,
  };
  if (!data) return outcome;
  const state = sessionState(data);
  if (state !== 'active') return ended(state === 'idle' ? 'idle' : 'expired');
  if (!force && !needsRefresh(data, appConfig.auth.refreshLeewaySeconds)) return outcome;
  try {
    const refreshed = await refreshSession(data, {
      correlationId,
      clientIp: clientIp(req),
      userAgent: req.headers.get('user-agent') ?? undefined,
    });
    if (!refreshed) return ended('expired');
    outcome.data = refreshed;
    const encoded = await encodeSession({ ...token, appcore: refreshed }, secret, sessionMaxAge);
    outcome.refreshedCookies = chunkSessionCookie(encoded);
  } catch {
    // transient backend failure — continue with the current (still valid) token
  }
  return outcome;
}

/** No session on a protected route: 401 for API calls, the sign-in page (and back) for pages. */
function signInRequired(
  req: NextRequest,
  correlationId: string,
  endReason: SessionOutcome['endReason'],
): NextResponse {
  const { pathname, search } = req.nextUrl;
  if (isApi(pathname)) {
    return unauthorized(correlationId, endReason ? 'AUTH_SESSION_EXPIRED' : 'UNAUTHENTICATED');
  }
  const url = new URL(appConfig.app.loginPath, req.url);
  url.searchParams.set('callbackUrl', `${pathname}${search}`);
  if (endReason) url.searchParams.set('reason', endReason);
  const res = NextResponse.redirect(url);
  res.headers.set('x-correlation-id', correlationId);
  return res;
}

/** A page the rights in the session cookie do not open (UX layer: the API decides). */
function refusedPage(pathname: string, data: AppCoreSessionData | undefined): boolean {
  if (!data || isApi(pathname)) return false;
  const required = requiredPermissionsFor(pathname);
  return !!required && !required.some((p) => hasPermission(data.user.permissions, p));
}

/** Where a page request goes instead, if anywhere: home, sign-in or forbidden. */
function pageRedirect(req: NextRequest, data: AppCoreSessionData | undefined): NextResponse | null {
  const { pathname } = req.nextUrl;
  if (data && (pathname === appConfig.app.loginPath || pathname === '/')) {
    return NextResponse.redirect(new URL(homePathFor(data.user), req.url));
  }
  if (!data && pathname === '/') {
    // Borrowers enter through /connect and come back to the borrower app; staff sign in.
    const borrower = Boolean(req.cookies.get(BORROWER_COOKIE)?.value);
    return NextResponse.redirect(new URL(borrower ? '/home' : appConfig.app.loginPath, req.url));
  }
  // Page-level permissions come from the navigation config (single source of truth).
  // UX layer only — the NestJS API enforces authorization on every call.
  if (refusedPage(pathname, data)) return NextResponse.redirect(new URL('/forbidden', req.url));
  return null;
}

/** The incoming cookies with the session's replaced by the refreshed ones (or dropped). */
function forwardedCookies(cookies: CookieLike[], session: SessionOutcome): string {
  const stale = new Set(sessionCookieNames(cookies));
  const kept = cookies.filter((c) => !stale.has(c.name));
  const next = [...kept, ...(session.refreshedCookies ?? [])];
  return next.map((c) => `${c.name}=${c.value}`).join('; ');
}

/** Sets the refreshed session cookies (removing stale chunks), or removes an ended session's. */
function writeSessionCookies(res: NextResponse, cookies: CookieLike[], session: SessionOutcome) {
  if (session.refreshedCookies) {
    const names = new Set(session.refreshedCookies.map((c) => c.name));
    sessionCookieNames(cookies)
      .filter((n) => !names.has(n))
      .forEach((n) => res.cookies.delete(n));
    session.refreshedCookies.forEach((c) =>
      res.cookies.set(c.name, c.value, sessionCookieOptions(sessionMaxAge)),
    );
  } else if (session.clearSession) {
    sessionCookieNames(cookies).forEach((n) => res.cookies.delete(n));
  }
}

export async function proxy(req: NextRequest): Promise<NextResponse> {
  const { pathname } = req.nextUrl;
  const incoming = req.headers.get('x-correlation-id');
  const correlationId = incoming && CORRELATION_ID.test(incoming) ? incoming : crypto.randomUUID();
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const isDev = process.env.NODE_ENV !== 'production';
  const csp = buildCsp(nonce, isDev);
  const e = env();

  // ── Rate limiting for authentication endpoints ────────────────────────────
  const limited = authRateLimit(req, correlationId);
  if (limited) return limited;

  // ── Session: idle timeout + proactive token refresh ───────────────────────
  const cookies = req.cookies.getAll();
  const token = await decodeSession(readSessionCookie(cookies), e.AUTH_SECRET);
  let session = await resolveSession(req, token, correlationId, e.AUTH_SECRET);
  // The rights in the cookie may be out of date: a change of roles ends the
  // person's sessions. Before a page is refused the backend is asked again, so
  // they are told to sign in again rather than that access is denied.
  if (!session.refreshedCookies && refusedPage(pathname, session.data)) {
    session = await resolveSession(req, token, correlationId, e.AUTH_SECRET, true);
  }

  // ── Route protection ───────────────────────────────────────────────────────
  if (!session.data && !isPublic(pathname)) {
    const res = signInRequired(req, correlationId, session.endReason);
    if (session.clearSession) sessionCookieNames(cookies).forEach((n) => res.cookies.delete(n));
    return res;
  }
  const redirect = pageRedirect(req, session.data);
  if (redirect) return redirect;

  // ── CSRF token: the browser's own while its signature holds, else a new one ─
  const presentedCsrf = req.cookies.get(CSRF_COOKIE)?.value;
  const csrfToken =
    presentedCsrf && isValidCsrfToken(presentedCsrf, e.CSRF_SECRET)
      ? presentedCsrf
      : issueCsrfToken(e.CSRF_SECRET);

  // ── Forward the request with correlation id, nonce and refreshed cookie ───
  const headers = new Headers(req.headers);
  headers.set('x-correlation-id', correlationId);
  headers.set('x-pathname', pathname);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', csp);
  // Always set here, so a value the browser sent under this name never gets through.
  headers.set(CSRF_FORWARD_HEADER, csrfToken);
  if (session.refreshedCookies || session.clearSession) {
    headers.set('cookie', forwardedCookies(cookies, session));
  }

  const res = NextResponse.next({ request: { headers } });
  res.headers.set('content-security-policy', csp);
  res.headers.set('x-correlation-id', correlationId);
  writeSessionCookies(res, cookies, session);

  // CSRF token cookie (signed double-submit). httpOnly: page scripts get the
  // token from GET /api/csrf, never from the cookie.
  if (csrfToken !== presentedCsrf) {
    res.cookies.set(CSRF_COOKIE, csrfToken, csrfCookieOptions(!isDev));
  }
  // The script-readable cookie of earlier releases.
  if (CSRF_COOKIE !== LEGACY_CSRF_COOKIE && req.cookies.has(LEGACY_CSRF_COOKIE)) {
    res.cookies.delete(LEGACY_CSRF_COOKIE);
  }
  return res;
}

export const config = {
  // A plain string literal (Next.js reads it at build time); `[.]` is a literal dot.
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*[.](?:png|jpg|jpeg|svg|ico|webp|woff2?)$).*)',
  ],
};
