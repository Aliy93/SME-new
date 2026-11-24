import { isTestLoginEnabled } from './dev-switches.js';
import { decryptJwt, encryptJwt, uuid } from './jwt.js';

/**
 * Borrower sessions (super-app sign-in).
 *
 * The backend issues and verifies a signed session token; the BFF keeps it in
 * an encrypted, httpOnly cookie and presents it on every borrower call, so the
 * browser never holds anything it can read. The rules are the ones the
 * borrower cookie always had: an idle window that slides, an absolute cap
 * measured from sign-in, and test sessions that die with the test switch.
 */

export interface BorrowerSessionPayload {
  borrowerId: string;
  phone: string;
  superAppToken: string;
  /**
   * Session was created through the authorization bypass. Carried in the signed
   * token so it cannot be forged, and checked wherever real money would move.
   */
  isTest?: boolean;
  /**
   * Identifies this sign-in. Anything that should happen once per login rather
   * than once per page — a welcome message — compares against it server-side.
   */
  sid?: string;
  /**
   * When this sign-in happened, in epoch milliseconds. Carried through every
   * renewal so the absolute cap is measured from the original connect, not from
   * the last request. Without it, a session that kept sliding would never end.
   */
  start?: number;
}

export interface IssuedBorrowerSession {
  token: string;
  expiresAt: Date;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/** The borrower session's absolute cap. */
export function borrowerSessionHours(): number {
  const configured = Number(process.env.BORROWER_SESSION_HOURS);
  const hours = Number.isFinite(configured) && configured > 0 ? configured : 8;
  return clamp(hours, 1, 24);
}

/** How long a borrower session may sit unused. */
export function borrowerIdleMs(): number {
  const configured = Number(process.env.BORROWER_IDLE_MINUTES);
  const minutes = Number.isFinite(configured) && configured > 0 ? configured : 30;
  return clamp(minutes, 5, 240) * 60_000;
}

/**
 * When the token issued now must stop working: the idle window from this
 * moment, or the absolute cap from sign-in, whichever comes first. Both limits
 * live in the token's own `exp`, so the signature check enforces them.
 */
function borrowerExpiry(startedAt: number): Date {
  const idleDeadline = Date.now() + borrowerIdleMs();
  const absoluteDeadline = startedAt + borrowerSessionHours() * 60 * 60_000;
  return new Date(Math.min(idleDeadline, absoluteDeadline));
}

async function sign(
  payload: BorrowerSessionPayload,
  expires: Date,
): Promise<IssuedBorrowerSession> {
  const seconds = Math.max(1, Math.round((expires.getTime() - Date.now()) / 1000));
  const token = await encryptJwt({ ...payload }, `${seconds}s`);
  return { token, expiresAt: expires };
}

export async function createBorrowerSession(
  payload: BorrowerSessionPayload,
): Promise<IssuedBorrowerSession> {
  const start = Date.now();
  return sign({ sid: uuid(), ...payload, start }, borrowerExpiry(start));
}

export interface VerifiedBorrowerSession {
  session: BorrowerSessionPayload;
  /** Set when the idle window was slid: the BFF replaces its cookie with it. */
  renewed: IssuedBorrowerSession | null;
}

/**
 * The borrower behind a session token, and a nudge to the idle clock.
 *
 * Verifying the session is also the moment we know the borrower is active, so
 * a token older than a minute is re-issued with a fresh idle window — capped,
 * always, at the absolute deadline carried in `start`.
 */
export async function verifyBorrowerSession(
  token: string | null | undefined,
): Promise<VerifiedBorrowerSession | null> {
  if (!token) return null;
  const payload = await decryptJwt<BorrowerSessionPayload & { iat?: number; exp?: number }>(token);
  if (!payload?.borrowerId) return null;
  // A real session always carries the super-app token; a test session has none.
  if (!payload.isTest && !payload.superAppToken) return null;
  // The bypass mints a session with no credential behind it. Honouring one on a
  // deployment where the bypass has since been switched off would let a token
  // issued during testing keep working in production.
  if (payload.isTest && !isTestLoginEnabled()) return null;

  const startedAt = payload.start ?? (payload.iat ? payload.iat * 1000 : Date.now());
  const expiry = borrowerExpiry(startedAt);
  if (expiry.getTime() <= Date.now()) return null;

  const { iat, exp: _exp, ...session } = payload;
  const current: BorrowerSessionPayload = { ...session, start: startedAt };

  // Re-signing on every single request would cost a signature per API call for
  // no gain; a minute of drift on a thirty-minute window changes nothing.
  const issuedAt = iat ? iat * 1000 : 0;
  const renewed = Date.now() - issuedAt > 60_000 ? await sign(current, expiry) : null;

  return { session: current, renewed };
}
