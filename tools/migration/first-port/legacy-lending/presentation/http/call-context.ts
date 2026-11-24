import { AsyncLocalStorage } from 'node:async_hooks';
import type { SessionUser } from '#modules/lending/domain/types.js';
import type { IssuedBorrowerSession } from '#modules/lending/infrastructure/borrower-session.js';

/**
 * What an endpoint may ask about the call it is serving: the staff member
 * (resolved from the AppCore principal), or the borrower session token the BFF
 * presented. Set by the lending controllers for the duration of one endpoint.
 */
export interface LendingCall {
  /** Staff member behind an `/admin` call; absent on borrower and machine calls. */
  staff?: SessionUser;
  /** Borrower session token the BFF forwarded (from its encrypted cookie). */
  borrowerToken?: string | null;
  /**
   * A borrower session to hand to the BFF: issued at sign-in, or re-issued with
   * a fresh idle window. `null` asks the BFF to drop its cookie.
   */
  borrowerSession?: IssuedBorrowerSession | null;
  ipAddress: string | null;
  userAgent: string | null;
  /** The browser path of the page a view serves (where to come back after /connect). */
  pagePath?: string;
}

const storage = new AsyncLocalStorage<LendingCall>();

export function runLendingCall<T>(call: LendingCall, work: () => T): T {
  return storage.run(call, work);
}

export function currentCall(): LendingCall | undefined {
  return storage.getStore();
}

/** Hands a new or renewed borrower session to the BFF with this response. */
export function issueBorrowerSession(session: IssuedBorrowerSession | null): void {
  const call = storage.getStore();
  if (call) call.borrowerSession = session;
}
