import {
  createParamDecorator,
  Inject,
  Injectable,
  Logger,
  type CallHandler,
  type CanActivate,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { map, type Observable } from 'rxjs';
import { ApiResult } from '#core/presentation/http/api-response.js';
import type { Request, Response } from 'express';
import { RequestContext } from '#core/infrastructure/context/request-context.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import type { RateLimitName } from '#modules/lending/domain/rate-limits.js';
import {
  BORROWER_SESSIONS,
  BorrowerSessionsUnavailable,
  type BorrowerSessionPayload,
  type BorrowerSessions,
} from '#modules/lending/kernel/application/ports/borrower-sessions.port.js';
import {
  LENDING_RATE_LIMITS,
  type LendingRateLimits,
} from '#modules/lending/kernel/application/ports/lending-rate-limits.port.js';
import { BorrowerIdentity } from '#modules/lending/borrowers/application/borrower-identity.service.js';
import type { BorrowerRecord } from '#modules/lending/borrowers/domain/borrower.js';

/** Header the BFF presents the borrower session id in (it keeps it in a sealed cookie). */
export const BORROWER_SESSION_HEADER = 'x-lending-borrower-session';
/**
 * Where a new or renewed session travels back to the BFF: `meta.borrowerSession`
 * of the response envelope (`{ token, expiresAt }`, or null to drop the
 * cookie) — in the body, so it is covered by payload encryption.
 */
export const BORROWER_SESSION_META = 'borrowerSession';

export interface IssuedSessionMeta {
  token: string;
  expiresAt: string;
}

export interface BorrowerContext {
  session: BorrowerSessionPayload;
  borrower: BorrowerRecord;
}

type BorrowerRequest = Request & {
  lendingBorrower?: BorrowerContext;
  /** Set when this request issued, renewed (or, with null, ended) the session. */
  lendingSessionChange?: IssuedSessionMeta | null;
};

/** The session id the BFF presented, if any. */
export function presentedSession(req: Request): string | null {
  const header = req.headers[BORROWER_SESSION_HEADER];
  return (Array.isArray(header) ? header[0] : header) ?? null;
}

/** While the session store is down borrowers are asked to wait; nobody is signed out. */
export async function reachSessions<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof BorrowerSessionsUnavailable)) throw error;
    new Logger('BorrowerSessions').error({ err: error.cause }, error.message);
    throw new ApiError(503, 'The service is temporarily unavailable. Please try again in a moment.');
  }
}

/** Records a session change for BorrowerSessionInterceptor to put in the envelope. */
export function changeBorrowerSession(
  req: Request,
  session: { token: string; expiresAt: Date } | null,
): void {
  (req as BorrowerRequest).lendingSessionChange = session
    ? { token: session.token, expiresAt: session.expiresAt.toISOString() }
    : null;
}

/**
 * Guards a borrower endpoint (routes are @Public for AppCore's staff
 * authentication; this is their authentication). The borrower is always taken
 * from the stored session — never from a request field — so no endpoint can be
 * pointed at somebody else's loans. A slid idle window comes back to the BFF in
 * the envelope's meta (BorrowerSessionInterceptor).
 */
@Injectable()
export class BorrowerSessionGuard implements CanActivate {
  constructor(
    @Inject(BORROWER_SESSIONS) private readonly sessions: BorrowerSessions,
    private readonly identity: BorrowerIdentity,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const req = http.getRequest<BorrowerRequest>();
    const expired = () => new ApiError(401, 'Your session has expired. Please reopen the app.');

    const verified = await reachSessions(this.sessions.verify(presentedSession(req)));
    if (!verified) throw expired();
    const borrower = await this.identity.find(verified.session.borrowerId).catch(() => null);
    if (!borrower || borrower.phoneNumber !== verified.session.phone) throw expired();
    if (borrower.status === 'BLOCKED') throw new ApiError(403, 'This account is blocked. Please contact support.');

    if (verified.renewed) changeBorrowerSession(req, verified.renewed);
    req.lendingBorrower = { session: verified.session, borrower };
    return true;
  }
}

/** Adds a session issued, renewed or ended by this request to the response envelope's meta. */
@Injectable()
export class BorrowerSessionInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<BorrowerRequest>();
    return next.handle().pipe(
      map((value: unknown) => {
        if (req.lendingSessionChange === undefined) return value;
        const result = value instanceof ApiResult ? value : new ApiResult(value ?? null);
        return new ApiResult(
          result.data,
          result.message,
          { ...result.meta, [BORROWER_SESSION_META]: req.lendingSessionChange },
          result.status,
        );
      }),
    );
  }
}

/** The signed-in borrower (only on routes guarded by BorrowerSessionGuard). */
export const CurrentBorrower = createParamDecorator((_: unknown, ctx: ExecutionContext): BorrowerContext => {
  const context = ctx.switchToHttp().getRequest<BorrowerRequest>().lendingBorrower;
  if (!context) throw new ApiError(401, 'Your session has expired. Please reopen the app.');
  return context;
});

/** The end-user address the BFF forwarded (for limits keyed on the caller). */
export function clientAddress(): string {
  return RequestContext.get()?.ipAddress ?? 'unknown';
}

export function clientMeta(): { ipAddress: string | null; userAgent: string | null } {
  const ctx = RequestContext.get();
  return { ipAddress: ctx?.ipAddress ?? null, userAgent: ctx?.userAgent ?? null };
}

/** Records an attempt; throws 429 with Retry-After when over the limit. */
export async function enforceLimit(
  limits: LendingRateLimits,
  res: Response,
  name: RateLimitName,
  identity: string,
  message = 'Too many requests. Please wait a moment and try again.',
): Promise<void> {
  const result = await limits.consume(name, identity);
  if (!result.ok) {
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    throw new ApiError(429, message);
  }
}

export { LENDING_RATE_LIMITS };
