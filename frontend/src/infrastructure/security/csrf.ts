import { randomBytes } from 'node:crypto';
import { deriveKey, hmac, safeEqual } from '@/infrastructure/security/sealed';

/**
 * CSRF protection for BFF route handlers (signed double-submit).
 *
 *   1. proxy.ts keeps a signed token in an httpOnly cookie (`__Host-` prefixed
 *      in production, so no sibling host can plant one) and forwards it to the
 *      route handlers in CSRF_FORWARD_HEADER;
 *   2. the browser asks GET /api/csrf for it (same-origin only: other sites
 *      cannot read the answer) and echoes it in X-CSRF-Token on every
 *      state-changing request;
 *   3. route handlers check that header against the cookie and the signature.
 *
 * Page scripts never read the cookie itself. Server actions additionally rely
 * on Next.js' built-in Origin check.
 */
export const CSRF_COOKIE =
  process.env.NODE_ENV === 'production' ? '__Host-appcore.csrf' : 'appcore.csrf';
/** The name the token cookie had when page scripts read it (removed when seen). */
export const LEGACY_CSRF_COOKIE = 'appcore.csrf';
export const CSRF_HEADER = 'x-csrf-token';
/**
 * proxy.ts → route handlers: the browser's current token (the one just issued,
 * on its first request). Always overwritten by the proxy, never trusted from
 * the browser, and never accepted in place of CSRF_HEADER.
 */
export const CSRF_FORWARD_HEADER = 'x-appcore-csrf-token';

export const csrfCookieOptions = (secure: boolean) => ({
  httpOnly: true,
  secure,
  sameSite: 'strict' as const,
  path: '/',
});

export function issueCsrfToken(secret: string): string {
  const nonce = randomBytes(18).toString('base64url');
  return `${nonce}.${hmac(nonce, deriveKey(secret, 'csrf'))}`;
}

export function isValidCsrfToken(token: string | undefined | null, secret: string): boolean {
  if (!token) return false;
  const [nonce, sig] = token.split('.');
  return !!nonce && !!sig && safeEqual(sig, hmac(nonce, deriveKey(secret, 'csrf')));
}

export function verifyCsrf(
  cookieToken: string | undefined,
  headerToken: string | null,
  secret: string,
): boolean {
  return (
    !!cookieToken &&
    !!headerToken &&
    safeEqual(cookieToken, headerToken) &&
    isValidCsrfToken(cookieToken, secret)
  );
}
