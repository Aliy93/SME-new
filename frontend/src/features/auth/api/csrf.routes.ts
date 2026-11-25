import { cookies, headers } from 'next/headers';
import { env } from '@/infrastructure/config/env';
import { CSRF_COOKIE, CSRF_FORWARD_HEADER, isValidCsrfToken } from '@/infrastructure/security/csrf';
import { ApiClientError } from '@/shared/errors/api-client-error';
import { publicApiRoute } from './api-route';

/**
 * GET /api/csrf — the browser's CSRF token, for the X-CSRF-Token header of its
 * state-changing calls. The cookie that holds it is httpOnly: proxy.ts hands
 * this handler the current token, or the one it is issuing with this very
 * response (a first visit has no cookie yet).
 *
 * Only same-origin pages can read the answer: the BFF sends no CORS headers,
 * and Cross-Origin-Resource-Policy plus nosniff stop other sites from loading
 * it as a script.
 */
export const csrfToken = publicApiRoute<{ token: string }>(async () => {
  const forwarded = (await headers()).get(CSRF_FORWARD_HEADER);
  const cookie = (await cookies()).get(CSRF_COOKIE)?.value;
  const token = forwarded ?? (isValidCsrfToken(cookie, env().CSRF_SECRET) ? cookie : undefined);
  if (!token) {
    throw new ApiClientError({
      code: 'SERVICE_UNAVAILABLE',
      message: 'The request could not be prepared. Refresh the page and try again.',
      status: 503,
    });
  }
  return { data: { token } };
});
