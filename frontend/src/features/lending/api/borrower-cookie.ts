import 'server-only';
import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import { env } from '@/infrastructure/config/env';
import { deriveKey, seal, unseal } from '@/infrastructure/security/sealed';
import { BORROWER_COOKIE } from './borrower-cookie-name';

/**
 * The borrower session, kept by the BFF.
 *
 * The backend keeps the session and issues its id at super-app sign-in. The
 * BFF stores the id sealed (AES-256-GCM) in an httpOnly cookie and presents it
 * on every borrower call, so the browser holds nothing it can read or replay
 * elsewhere, and the backend can end the session at any moment.
 */
/** Header the backend reads the borrower session id from. */
export const BORROWER_SESSION_HEADER = 'x-lending-borrower-session';

const key = () => deriveKey(env().AUTH_SECRET, 'lending-borrower-session');

export interface IssuedBorrowerSession {
  token: string;
  expiresAt: string;
}

/** The borrower session id of this request, if any. */
export async function readBorrowerToken(): Promise<string | null> {
  const raw = (await cookies()).get(BORROWER_COOKIE)?.value;
  if (!raw) return null;
  return unseal<{ t: string }>(raw, key())?.t ?? null;
}

/** Sets (or, with null, clears) the borrower cookie on a response. */
export function writeBorrowerCookie(
  res: NextResponse,
  session: IssuedBorrowerSession | null,
): void {
  if (!session) {
    // A __Host- cookie is only replaced by one with the same attributes.
    res.cookies.set(BORROWER_COOKIE, '', {
      httpOnly: true,
      secure: env().NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
    return;
  }
  res.cookies.set(BORROWER_COOKIE, seal({ t: session.token }, key()), {
    httpOnly: true,
    secure: env().NODE_ENV === 'production',
    // The super app opens the web view by navigation; Lax keeps the cookie on that first request.
    sameSite: 'lax',
    path: '/',
    expires: new Date(session.expiresAt),
  });
}
