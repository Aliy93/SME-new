import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import { FieldEncryption } from '#core/infrastructure/crypto/field-encryption.js';
import { KEY_VALUE_STORE, type KeyValueStore } from '#core/infrastructure/kv/key-value-store.js';
import {
  BorrowerSessionsUnavailable,
  type BorrowerSessionPayload,
  type BorrowerSessions,
  type IssuedBorrowerSession,
  type VerifiedBorrowerSession,
} from '../application/ports/borrower-sessions.port.js';

type Stored = BorrowerSessionPayload & { start: number };

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** The store's clock is moved at most this often. */
const SLIDE_MS = 60_000;

/**
 * Borrower sessions in the key/value store (Redis in production):
 *
 *   borrower-session:<SHA-256 of the id> → the session, encrypted (SESSION_SECRET)
 *   borrower-sessions:<borrower>         → the keys of that borrower's sessions
 *
 * The id is 256 random bits and is never stored, so a copy of the store opens
 * no session and shows no super-app token. The idle window is the key's own
 * time to live, slid on use (EXPIRE, which cannot bring back a session that
 * has just been ended) and capped at the absolute deadline from sign-in.
 */
@Injectable()
export class KvBorrowerSessions implements BorrowerSessions {
  private readonly encryption: FieldEncryption;
  private readonly idleMs: number;
  private readonly capMs: number;
  private readonly testLogin: boolean;

  constructor(
    @Inject(KEY_VALUE_STORE) private readonly kv: KeyValueStore,
    @Inject(APP_CONFIG) config: AppConfig,
  ) {
    this.encryption = new FieldEncryption(
      createHash('sha256').update('borrower-session-store').update(config.lending.sessionKey).digest(),
    );
    this.idleMs = config.lending.borrowerIdleMinutes * 60_000;
    this.capMs = config.lending.borrowerSessionHours * 3_600_000;
    this.testLogin = config.lending.dev.testLogin;
  }

  create(payload: BorrowerSessionPayload): Promise<IssuedBorrowerSession> {
    return this.reach(async () => {
      const start = Date.now();
      const token = randomBytes(32).toString('base64url');
      const key = keyOf(token);
      const expiresAt = this.expiry(start);
      const stored: Stored = { ...payload, start };
      await this.kv.set(key, this.encryption.encrypt(JSON.stringify(stored)), {
        ttlSeconds: secondsUntil(expiresAt),
      });
      await this.kv.setAdd(indexOf(payload.borrowerId), key, Math.ceil(this.capMs / 1000));
      return { token, expiresAt };
    });
  }

  verify(token: string | null | undefined): Promise<VerifiedBorrowerSession | null> {
    return this.reach(async () => {
      if (!token || !TOKEN.test(token)) return null;
      const key = keyOf(token);
      const raw = await this.kv.get(key);
      const session = raw ? this.read(raw) : null;
      if (!session) return null;
      const expiresAt = this.expiry(session.start);
      if (expiresAt.getTime() <= Date.now() || !this.acceptable(session)) {
        await this.forget(key, session.borrowerId);
        return null;
      }
      const remaining = await this.kv.ttl(key);
      const slide = expiresAt.getTime() - (Date.now() + remaining) > SLIDE_MS;
      if (slide) await this.kv.expire(key, secondsUntil(expiresAt));
      return { session, renewed: slide ? { token, expiresAt } : null };
    });
  }

  end(token: string | null | undefined): Promise<void> {
    return this.reach(async () => {
      if (!token || !TOKEN.test(token)) return;
      const key = keyOf(token);
      const raw = await this.kv.get(key);
      await this.forget(key, raw ? this.read(raw)?.borrowerId : undefined);
    });
  }

  endAll(borrowerId: string): Promise<number> {
    return this.reach(async () => {
      const keys = await this.kv.setMembers(indexOf(borrowerId));
      const ended = keys.length ? await this.kv.delete(...keys) : 0;
      await this.kv.delete(indexOf(borrowerId));
      return ended;
    });
  }

  private expiry(start: number): Date {
    return new Date(Math.min(Date.now() + this.idleMs, start + this.capMs));
  }

  /** A real session carries the super-app token; a test session must not outlive the test switch. */
  private acceptable(session: Stored): boolean {
    return session.isTest ? this.testLogin : Boolean(session.superAppToken);
  }

  private read(raw: string): Stored | null {
    try {
      const value = JSON.parse(this.encryption.decrypt(raw)) as Partial<Stored>;
      return value.borrowerId && value.phone && value.start ? (value as Stored) : null;
    } catch {
      // Written with another SESSION_SECRET, or damaged.
      return null;
    }
  }

  private async forget(key: string, borrowerId: string | undefined): Promise<void> {
    await this.kv.delete(key);
    if (borrowerId) await this.kv.setRemove(indexOf(borrowerId), key);
  }

  private async reach<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw new BorrowerSessionsUnavailable(error);
    }
  }
}

const keyOf = (token: string): string =>
  `borrower-session:${createHash('sha256').update(token).digest('base64url')}`;
const indexOf = (borrowerId: string): string => `borrower-sessions:${borrowerId}`;
const secondsUntil = (at: Date): number => Math.max(1, Math.ceil((at.getTime() - Date.now()) / 1000));
