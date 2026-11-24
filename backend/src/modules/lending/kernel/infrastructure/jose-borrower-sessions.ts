import { Inject, Injectable } from '@nestjs/common';
import { SignJWT, jwtVerify } from 'jose';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import type {
  BorrowerSessionPayload,
  BorrowerSessions,
  IssuedBorrowerSession,
  VerifiedBorrowerSession,
} from '../application/ports/borrower-sessions.port.js';

type Claims = BorrowerSessionPayload & { iat?: number; exp?: number };

/**
 * Borrower session tokens: HS256 with SESSION_SECRET. Both limits (idle window
 * from now, absolute cap from sign-in) live in the token's own `exp`, so the
 * signature check enforces them; a token older than a minute is re-issued with
 * a fresh idle window, always capped at the absolute deadline.
 */
@Injectable()
export class JoseBorrowerSessions implements BorrowerSessions {
  private readonly key: Uint8Array;
  private readonly idleMs: number;
  private readonly capMs: number;
  private readonly testLogin: boolean;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.key = config.lending.sessionKey;
    this.idleMs = config.lending.borrowerIdleMinutes * 60_000;
    this.capMs = config.lending.borrowerSessionHours * 3_600_000;
    this.testLogin = config.lending.dev.testLogin;
  }

  private expiry(startedAt: number): Date {
    return new Date(Math.min(Date.now() + this.idleMs, startedAt + this.capMs));
  }

  private async sign(payload: BorrowerSessionPayload, expires: Date): Promise<IssuedBorrowerSession> {
    const seconds = Math.max(1, Math.round((expires.getTime() - Date.now()) / 1000));
    const token = await new SignJWT({ ...payload })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(`${seconds}s`)
      .sign(this.key);
    return { token, expiresAt: expires };
  }

  create(payload: BorrowerSessionPayload): Promise<IssuedBorrowerSession> {
    const start = Date.now();
    return this.sign({ sid: globalThis.crypto.randomUUID(), ...payload, start }, this.expiry(start));
  }

  async verify(token: string | null | undefined): Promise<VerifiedBorrowerSession | null> {
    if (!token) return null;
    let payload: Claims;
    try {
      payload = (await jwtVerify<Claims>(token, this.key, { algorithms: ['HS256'] })).payload;
    } catch {
      return null;
    }
    if (!payload.borrowerId) return null;
    // A real session always carries the super-app token; a test session has none.
    if (!payload.isTest && !payload.superAppToken) return null;
    // A test session must not outlive the test switch.
    if (payload.isTest && !this.testLogin) return null;

    const startedAt = payload.start ?? (payload.iat ? payload.iat * 1000 : Date.now());
    const expiry = this.expiry(startedAt);
    if (expiry.getTime() <= Date.now()) return null;

    const { iat, exp: _exp, ...session } = payload;
    const current: BorrowerSessionPayload = { ...session, start: startedAt };
    const issuedAt = iat ? iat * 1000 : 0;
    const renewed = Date.now() - issuedAt > 60_000 ? await this.sign(current, expiry) : null;
    return { session: current, renewed };
  }
}
