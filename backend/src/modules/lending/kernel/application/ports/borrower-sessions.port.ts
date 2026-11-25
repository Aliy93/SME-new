/**
 * Borrower sessions (super-app sign-in), kept on the server. The borrower's
 * side holds only a random id, which the BFF seals in an httpOnly cookie; the
 * super-app token stays here. An idle window that slides, an absolute cap from
 * sign-in, and test sessions that die with the test switch. Ending a session
 * takes effect on its very next request.
 */
export interface BorrowerSessionPayload {
  borrowerId: string;
  phone: string;
  superAppToken: string;
  /** Created through the test sign-in; checked wherever real money would move. */
  isTest?: boolean;
  /** Sign-in time (epoch ms), for the absolute cap. */
  start?: number;
}

export interface IssuedBorrowerSession {
  /** The session id the BFF presents on every call. */
  token: string;
  expiresAt: Date;
}

export interface VerifiedBorrowerSession {
  session: BorrowerSessionPayload;
  /** Set when the idle window was slid: the BFF moves its cookie's expiry. */
  renewed: IssuedBorrowerSession | null;
}

/** The session store cannot be reached: nobody is signed out, the call is refused for now. */
export class BorrowerSessionsUnavailable extends Error {
  constructor(cause: unknown) {
    super('The borrower session store is unavailable', { cause });
    this.name = 'BorrowerSessionsUnavailable';
  }
}

export interface BorrowerSessions {
  create(payload: BorrowerSessionPayload): Promise<IssuedBorrowerSession>;
  /** Null when there is no such session; throws BorrowerSessionsUnavailable when the store is down. */
  verify(token: string | null | undefined): Promise<VerifiedBorrowerSession | null>;
  /** Sign-out: ends this session. */
  end(token: string | null | undefined): Promise<void>;
  /** Ends every session of a borrower (blocked, phone number changed); returns how many. */
  endAll(borrowerId: string): Promise<number>;
}

export const BORROWER_SESSIONS = Symbol('BorrowerSessions');
