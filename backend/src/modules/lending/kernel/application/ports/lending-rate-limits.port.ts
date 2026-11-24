import type { RateLimitName, RateLimitResult } from '#modules/lending/domain/rate-limits.js';

/** Per-action limits (domain/rate-limits.ts), shared by every instance. */
export interface LendingRateLimits {
  consume(name: RateLimitName, identity: string): Promise<RateLimitResult>;
  /** Drops a window (after a successful sign-in, so a genuine user is never left throttled). */
  clear(name: RateLimitName, identity: string): Promise<void>;
}

export const LENDING_RATE_LIMITS = Symbol('LendingRateLimits');
