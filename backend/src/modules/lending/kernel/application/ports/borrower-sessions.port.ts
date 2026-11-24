/**
 * Borrower sessions (super-app sign-in). The backend issues and verifies a
 * signed token; the BFF keeps it in an encrypted httpOnly cookie. An idle
 * window that slides, an absolute cap from sign-in, and test sessions that die
 * with the test switch.
 */
export interface BorrowerSessionPayload {
  borrowerId: string;
  phone: string;
  superAppToken: string;
  /** Created through the test sign-in; checked wherever real money would move. */
  isTest?: boolean;
  /** Identifies this sign-in (once-per-login work compares against it). */
  sid?: string;
  /** Sign-in time (epoch ms), carried through renewals for the absolute cap. */
  start?: number;
}

export interface IssuedBorrowerSession {
  token: string;
  expiresAt: Date;
}

export interface VerifiedBorrowerSession {
  session: BorrowerSessionPayload;
  /** Set when the idle window was slid: the BFF replaces its cookie with it. */
  renewed: IssuedBorrowerSession | null;
}

export interface BorrowerSessions {
  create(payload: BorrowerSessionPayload): Promise<IssuedBorrowerSession>;
  verify(token: string | null | undefined): Promise<VerifiedBorrowerSession | null>;
}

export const BORROWER_SESSIONS = Symbol('BorrowerSessions');
