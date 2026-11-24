// Ported from SME-L src/lib/security.test.ts (the parts whose code moved to the lending module;
// origin checks, security headers and staff passwords are AppCore's and tested there).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  SecretConfigurationError,
  isPlaceholderSecret,
  optionalSecret,
  requireSecret,
  resetSecretCache,
  secretsMatch,
} from './secrets.js';
import {
  secureHex,
  secureInt,
  securePick,
  secureShuffle,
  secureUuid,
} from '#modules/lending/domain/random.js';
import { RATE_LIMITS, clearRateLimit, consumeRateLimit, resetAllRateLimits } from './rate-limit.js';

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  resetSecretCache();
  resetAllRateLimits();
});

// ---------------------------------------------------------------------------
// Secrets
// ---------------------------------------------------------------------------

describe('requireSecret', () => {
  beforeEach(() => resetSecretCache());

  it('refuses an unset value rather than defaulting to an empty key', () => {
    delete process.env.TEST_SECRET;
    expect(() => requireSecret('TEST_SECRET')).toThrow(SecretConfigurationError);
  });

  it('refuses a blank value', () => {
    process.env.TEST_SECRET = '   ';
    expect(() => requireSecret('TEST_SECRET')).toThrow(SecretConfigurationError);
  });

  it('refuses the placeholder shipped in .env.example', () => {
    process.env.TEST_SECRET = 'change-me-to-a-long-random-string';
    expect(() => requireSecret('TEST_SECRET')).toThrow(/placeholder/i);
  });

  it('refuses a value shorter than the minimum', () => {
    process.env.TEST_SECRET = 'short';
    expect(() => requireSecret('TEST_SECRET', { minLength: 32 })).toThrow(/at least 32/);
  });

  it('accepts and trims a real secret', () => {
    process.env.TEST_SECRET = `  ${'k'.repeat(48)}  `;
    expect(requireSecret('TEST_SECRET')).toBe('k'.repeat(48));
  });

  it('treats a placeholder as such regardless of case or padding', () => {
    expect(isPlaceholderSecret('  CHANGE-ME  ')).toBe(true);
    expect(isPlaceholderSecret('Placeholder')).toBe(true);
    expect(isPlaceholderSecret('OK82vJLU7XlttuLOWb6XOrR6zO1WQ3Bf')).toBe(false);
  });

  it('optionalSecret returns null when unset but still validates when present', () => {
    delete process.env.TEST_SECRET;
    expect(optionalSecret('TEST_SECRET')).toBeNull();

    process.env.TEST_SECRET = 'change-me';
    expect(() => optionalSecret('TEST_SECRET', { minLength: 8 })).toThrow(/placeholder/i);
  });
});

describe('secretsMatch', () => {
  it('matches identical values', () => {
    expect(secretsMatch('a'.repeat(40), 'a'.repeat(40))).toBe(true);
  });

  it('rejects differing values, including ones sharing a long prefix', () => {
    expect(secretsMatch('abcdefghijklmnop', 'abcdefghijklmnoq')).toBe(false);
  });

  it('rejects on a length difference without throwing', () => {
    expect(secretsMatch('abc', 'abcdef')).toBe(false);
  });

  it('never matches an empty or missing operand', () => {
    expect(secretsMatch('', '')).toBe(false);
    expect(secretsMatch(null, null)).toBe(false);
    expect(secretsMatch(undefined, 'abc')).toBe(false);
    expect(secretsMatch('abc', '')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Randomness
// ---------------------------------------------------------------------------

describe('secure randomness', () => {
  it('produces a well-formed v4 UUID', () => {
    expect(secureUuid()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('does not repeat itself across many draws', () => {
    const seen = new Set(Array.from({ length: 500 }, () => secureUuid()));
    expect(seen.size).toBe(500);
  });

  it('secureHex returns the requested byte count as hex', () => {
    expect(secureHex(8)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('secureInt stays inside the half-open range', () => {
    for (let i = 0; i < 2000; i += 1) {
      const value = secureInt(7);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(7);
    }
  });

  it('secureInt covers every value of a small range', () => {
    const counts = new Map<number, number>();
    for (let i = 0; i < 3000; i += 1) {
      const value = secureInt(5);
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    expect(counts.size).toBe(5);
    // Rejection sampling means no modulo bias; every bucket should be near 600.
    for (const count of counts.values()) expect(count).toBeGreaterThan(400);
  });

  it('secureInt rejects a non-positive bound', () => {
    expect(() => secureInt(0)).toThrow(RangeError);
    expect(() => secureInt(-1)).toThrow(RangeError);
    expect(() => secureInt(2.5)).toThrow(RangeError);
  });

  it('securePick refuses an empty collection instead of returning undefined', () => {
    expect(() => securePick([])).toThrow(RangeError);
    expect(securePick(['x'])).toBe('x');
  });

  it('secureShuffle preserves every element', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const shuffled = secureShuffle([...input]);
    expect([...shuffled].sort((a, b) => a - b)).toEqual(input);
  });
});

// ---------------------------------------------------------------------------
// Rate limiting
// ---------------------------------------------------------------------------

describe('consumeRateLimit', () => {
  it('allows exactly the configured number of attempts', () => {
    const rule = { limit: 3, windowMs: 60_000 };
    expect(consumeRateLimit('adminLogin', 'a', rule).ok).toBe(true);
    expect(consumeRateLimit('adminLogin', 'a', rule).ok).toBe(true);
    expect(consumeRateLimit('adminLogin', 'a', rule).ok).toBe(true);
    expect(consumeRateLimit('adminLogin', 'a', rule).ok).toBe(false);
  });

  it('reports a retry delay once the window is exhausted', () => {
    const rule = { limit: 1, windowMs: 60_000 };
    consumeRateLimit('adminLogin', 'b', rule);
    const blocked = consumeRateLimit('adminLogin', 'b', rule);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it('keeps identities separate, so one account cannot exhaust another budget', () => {
    const rule = { limit: 1, windowMs: 60_000 };
    expect(consumeRateLimit('adminLogin', 'user-a', rule).ok).toBe(true);
    expect(consumeRateLimit('adminLogin', 'user-b', rule).ok).toBe(true);
    expect(consumeRateLimit('adminLogin', 'user-a', rule).ok).toBe(false);
  });

  it('keeps named limits separate from each other', () => {
    const rule = { limit: 1, windowMs: 60_000 };
    expect(consumeRateLimit('adminLogin', 'shared', rule).ok).toBe(true);
    expect(consumeRateLimit('loanApplication', 'shared', rule).ok).toBe(true);
  });

  it('expires the window once its time has passed', () => {
    const rule = { limit: 1, windowMs: 1 };
    consumeRateLimit('adminLogin', 'c', rule);
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(consumeRateLimit('adminLogin', 'c', rule).ok).toBe(true);
        resolve();
      }, 10);
    });
  });

  it('clearRateLimit frees the identity, so a genuine sign-in is not left throttled', () => {
    const rule = { limit: 1, windowMs: 60_000 };
    consumeRateLimit('adminLogin', 'd', rule);
    expect(consumeRateLimit('adminLogin', 'd', rule).ok).toBe(false);
    clearRateLimit('adminLogin', 'd');
    expect(consumeRateLimit('adminLogin', 'd', rule).ok).toBe(true);
  });

  it('every named rule is a positive limit over a positive window', () => {
    for (const [name, rule] of Object.entries(RATE_LIMITS)) {
      expect(rule.limit, name).toBeGreaterThan(0);
      expect(rule.windowMs, name).toBeGreaterThan(0);
    }
  });
});

// ---------------------------------------------------------------------------
// Request context
// ---------------------------------------------------------------------------
