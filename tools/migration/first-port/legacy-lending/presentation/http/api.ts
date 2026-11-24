import { ZodError } from 'zod/v3';
import { ValidationError } from '#core/domain/errors/app-error.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { findMarkupField } from '#modules/lending/domain/plain-text.js';
import type { PermissionAction, SessionUser } from '#modules/lending/domain/types.js';
import {
  verifyBorrowerSession,
  type BorrowerSessionPayload,
} from '#modules/lending/infrastructure/borrower-session.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { currentCall, issueBorrowerSession } from './call-context.js';
import { EndpointResponse, type EndpointRequest } from './endpoint.js';

export { ApiError };

/**
 * Helpers the lending endpoints share: guards, body parsing, paging and the
 * standard answers. The names and behaviour are the ones the endpoints were
 * written against; only the plumbing underneath is AppCore's.
 */

export function jsonError(message: string, status = 400, extra?: Record<string, unknown>) {
  return EndpointResponse.json({ error: message, ...extra }, { status });
}

export function jsonOk<T>(data: T, status = 200) {
  return EndpointResponse.json(data, { status });
}

/** Who sent this, as far as it can be trusted (forwarded and signed by the BFF). */
export function clientMeta(_req?: EndpointRequest) {
  const call = currentCall();
  return {
    ipAddress: call?.ipAddress ?? null,
    userAgent: call?.userAgent ?? null,
  };
}

/** The staff member behind this call, or null on a borrower or machine call. */
export function currentStaff(): SessionUser | null {
  return currentCall()?.staff ?? null;
}

/**
 * Guards a staff endpoint. The controller has already checked the module's
 * `read` right; endpoints re-check the specific action because the controller
 * cannot tell a create from a delete.
 */
export function requirePermission(
  moduleKey: string,
  action: PermissionAction,
): Promise<{ user: SessionUser } | { response: EndpointResponse }> {
  const user = currentStaff();
  if (!user) return Promise.resolve({ response: jsonError('Not authenticated', 401) });
  if (!hasPermission(user, moduleKey, action)) {
    return Promise.resolve({
      response: jsonError(`You do not have permission to ${action} ${moduleKey}.`, 403),
    });
  }
  return Promise.resolve({ user });
}

export function isGuardFailure(
  result: { user: SessionUser } | { response: EndpointResponse },
): result is { response: EndpointResponse } {
  return 'response' in result;
}

/**
 * The provider a staff member is confined to, as a Prisma `where` fragment.
 * An unscoped account (platform staff) gets an empty object.
 */
export function providerWhere(user: Pick<SessionUser, 'providerId'>): { providerId?: string } {
  return user.providerId ? { providerId: user.providerId } : {};
}

/** Refuses access to another provider's record, with the same answer as "not found". */
export function assertProviderAccess(
  user: Pick<SessionUser, 'providerId'>,
  providerId: string | null | undefined,
  what = 'Record',
) {
  if (user.providerId && providerId !== user.providerId) {
    throw new ApiError(404, `${what} not found.`);
  }
}

/**
 * Runs an endpoint body. A plain value becomes a JSON response; an `ApiError`
 * passes through to AppCore's exception filter; a Zod failure names the field
 * (first issue as the message, every issue in the details); anything else is
 * an internal error the filter logs with the correlation id.
 */
export async function handle<T>(fn: () => Promise<T>): Promise<EndpointResponse> {
  try {
    const result = await fn();
    if (result instanceof EndpointResponse) return result;
    return EndpointResponse.json(result);
  } catch (error: unknown) {
    if (error instanceof ZodError) {
      const issue = error.issues[0];
      throw new ValidationError(
        error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
        issue?.message || 'Invalid request.',
      );
    }
    throw error;
  }
}

export function parsePaging(req: EndpointRequest | URL, defaultSize = 25) {
  const url = req instanceof URL ? req : new URL(req.url);
  const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1);
  const rawSize = Number(url.searchParams.get('pageSize') ?? defaultSize) || defaultSize;
  const pageSize = Math.min(200, Math.max(1, rawSize));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

export const MAX_JSON_BODY_BYTES = 256 * 1024;

/**
 * Reads a JSON body, or the response that refuses it: an oversized body, a
 * body that is not JSON, or one carrying HTML/script tags in a text field.
 * Callers narrow with `instanceof EndpointResponse` and return it as-is.
 */
export async function readJsonBody<T = Record<string, unknown>>(
  req: EndpointRequest,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<T | EndpointResponse> {
  const tooLarge = () => jsonError('Request body is too large.', 413);

  const text = await req.text().catch(() => '');
  if (text.length > maxBytes) return tooLarge();
  if (!text) return {} as T;

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return jsonError('Request body is not valid JSON.', 400);
  }
  if (!parsed || typeof parsed !== 'object') {
    return jsonError('Request body must be a JSON object.', 400);
  }

  const markupField = findMarkupField(parsed);
  if (markupField) {
    return jsonError('HTML and script tags are not allowed here.', 400, { field: markupField });
  }

  return parsed as T;
}

/** A ready-to-return 429 with the standard `Retry-After` header. */
export function tooManyRequests(retryAfterSeconds: number, message?: string) {
  const seconds = Math.max(1, retryAfterSeconds);
  const res = jsonError(message ?? 'Too many requests. Please wait a moment and try again.', 429, {
    retryAfterSeconds: seconds,
  });
  res.headers.set('Retry-After', String(seconds));
  return res;
}

export interface BorrowerContext {
  session: BorrowerSessionPayload;
  borrower: {
    id: string;
    phoneNumber: string;
    fullName: string | null;
    status: string;
    isNpl: boolean;
  };
}

/**
 * Guards a borrower endpoint. The borrower is always taken from the signed
 * session — never from a request field — so no endpoint can be pointed at
 * somebody else's loans.
 */
export async function requireBorrower(): Promise<BorrowerContext | { response: EndpointResponse }> {
  const expired = () => ({
    response: jsonError('Your session has expired. Please reopen the app.', 401),
  });
  const verified = await verifyBorrowerSession(currentCall()?.borrowerToken);
  if (!verified) return expired();
  const { session, renewed } = verified;

  const borrower = await prisma.borrower.findUnique({
    where: { id: session.borrowerId },
    select: { id: true, phoneNumber: true, fullName: true, status: true, isNpl: true },
  });
  if (!borrower || borrower.phoneNumber !== session.phone) return expired();
  if (borrower.status === 'BLOCKED') {
    return { response: jsonError('This account is blocked. Please contact support.', 403) };
  }
  // The idle window slid: the BFF replaces its cookie with the new token.
  if (renewed) issueBorrowerSession(renewed);
  return { session, borrower };
}

export function isBorrowerFailure(
  result: BorrowerContext | { response: EndpointResponse },
): result is { response: EndpointResponse } {
  return 'response' in result;
}
