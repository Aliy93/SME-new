/**
 * Per-action limits on borrower and machine endpoints, on top of AppCore's
 * per-IP throttling. `identity` is the account when there is one and the
 * caller's address otherwise: keying an authenticated limit on the address
 * would let one shared NAT exhaust everybody's budget, and keying an
 * unauthenticated one on a claimed identity would let the caller reset it.
 */
export interface RateLimitRule {
  /** Attempts permitted inside one window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  /** Seconds until the window resets — the value for `Retry-After`. */
  retryAfterSeconds: number;
}

export const RATE_LIMITS = {
  /** Super-app token exchange. Generous: a flaky webview retries on its own. */
  sessionExchange: { limit: 500, windowMs: 5 * 60_000 },
  /** The test-login bypass, which mints a session without any credential. */
  testLogin: { limit: 10, windowMs: 10 * 60_000 },
  /** Eligibility checks read scoring data; a borrower needs very few. */
  eligibility: { limit: 30, windowMs: 60_000 },
  /** Loan applications. A borrower never legitimately needs more than a few. */
  loanApplication: { limit: 5, windowMs: 10 * 60_000 },
  /** Document uploads. */
  documentUpload: { limit: 30, windowMs: 10 * 60_000 },
  /** Starting a file sent in pieces: one per document. */
  uploadStart: { limit: 30, windowMs: 10 * 60_000 },
  /** Pieces of files: a 5 MB document is 27 of them. */
  uploadPart: { limit: 600, windowMs: 10 * 60_000 },
  /** Starting a wallet repayment. */
  paymentInitiation: { limit: 10, windowMs: 5 * 60_000 },
  /** Gateway callbacks. High, because a gateway legitimately retries. */
  paymentCallback: { limit: 120, windowMs: 60_000 },
  /** Account lookups against core banking. */
  accountLookup: { limit: 20, windowMs: 5 * 60_000 },
  /** Choosing the account in use: each choice can have the bank read a statement. */
  accountChoice: { limit: 10, windowMs: 5 * 60_000 },
  /** Maintenance tick — one scheduler, so anything more is someone probing. */
  cronTick: { limit: 30, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitName = keyof typeof RATE_LIMITS;
