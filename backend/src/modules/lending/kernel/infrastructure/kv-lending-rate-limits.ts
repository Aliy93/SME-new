import { Inject, Injectable } from '@nestjs/common';
import {
  KEY_VALUE_STORE,
  type KeyValueStore,
} from '#core/infrastructure/kv/key-value-store.js';
import {
  RATE_LIMITS,
  type RateLimitName,
  type RateLimitResult,
} from '#modules/lending/domain/rate-limits.js';
import type { LendingRateLimits } from '../application/ports/lending-rate-limits.port.js';

/**
 * Fixed-window counters in AppCore's key-value store (Redis in production), so
 * the limits hold across instances rather than per process.
 */
@Injectable()
export class KvLendingRateLimits implements LendingRateLimits {
  constructor(@Inject(KEY_VALUE_STORE) private readonly kv: KeyValueStore) {}

  private key(name: RateLimitName, identity: string): string {
    return `lending:rl:${name}:${identity}`;
  }

  async consume(name: RateLimitName, identity: string): Promise<RateLimitResult> {
    const rule = RATE_LIMITS[name];
    const { value, ttlMs } = await this.kv.increment(
      this.key(name, identity),
      Math.ceil(rule.windowMs / 1000),
    );
    const retryAfterSeconds = Math.max(1, Math.ceil(ttlMs / 1000));
    if (value > rule.limit) return { ok: false, remaining: 0, retryAfterSeconds };
    return {
      ok: true,
      remaining: rule.limit - value,
      retryAfterSeconds: value === 1 ? 0 : retryAfterSeconds,
    };
  }

  async clear(name: RateLimitName, identity: string): Promise<void> {
    await this.kv.delete(this.key(name, identity));
  }
}
