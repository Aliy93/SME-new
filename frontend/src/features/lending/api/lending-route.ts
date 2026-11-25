import 'server-only';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  apiRoute,
  parseWith,
  publicApiRoute,
  readJson,
  type ApiResult,
} from '@/features/auth/api/api-route';
import type { AccessRequirement } from '@/features/auth/permissions';
import type { BackendResult } from '@/infrastructure/api/backend-client';
import type { ApiData, ApiOperation, ApiSchemas } from '@/shared/api';
import { ApiClientError, isApiClientError } from '@/shared/errors/api-client-error';
import {
  BORROWER_SESSION_HEADER,
  readBorrowerToken,
  writeBorrowerCookie,
  type IssuedBorrowerSession,
} from './borrower-cookie';

/**
 * Route factories of the lending BFF. Every lending endpoint is one line built
 * on these, named after its backend operation, so the response type comes from
 * the shared contract:
 *
 *   export const listLoans = staffRoute('GET /lending/loans', 'lending.loans:read', {
 *     query: ['status', 'q', 'page', 'pageSize'],
 *   });
 *
 * They add what the lending endpoints share: path parameters filled from the
 * route, a bounded copy of the known query parameters, the maker's reason for
 * maker–checker changes, files as downloads, and — for the borrower app — the
 * sealed borrower session. The backend stays the authority on every permission.
 */

export type LendingOperation = Extract<ApiOperation, `${string} /lending/${string}`>;
type Params = Record<string, string>;
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface BodyParser {
  safeParse: (
    value: unknown,
  ) =>
    | { success: true; data: unknown }
    | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } };
}

export interface LendingRouteOptions {
  /** Query parameters copied to the backend (each bounded to 200 characters). */
  query?: readonly string[];
  /** Validates the JSON body before it is sent on (default: any JSON object). */
  body?: BodyParser;
  /** Reports and uploads can take longer than a normal call. */
  timeoutMs?: number;
}

const anyObject = z.record(z.string(), z.unknown());
const CHANGE_REASON = 'x-change-reason';

function split(operation: string): { method: Method; template: string } {
  const [method, template] = operation.split(' ') as [Method, string];
  return { method, template };
}

/** "/lending/loans/{id}" + { id } → "/lending/loans/abc". */
function fill(template: string, params: Params): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    encodeURIComponent(params[name] ?? ''),
  );
}

/**
 * Longest query value passed on: a page of ids fits. The backend decides what
 * each parameter may hold; cutting one short would change what is asked for.
 */
const MAX_QUERY_VALUE = 8_000;

function queryOf(req: Request, names: readonly string[] = []): Record<string, string> {
  const search = new URL(req.url).searchParams;
  const query: Record<string, string> = {};
  for (const name of names) {
    const value = search.get(name);
    if (value) query[name] = value.slice(0, MAX_QUERY_VALUE);
  }
  return query;
}

async function bodyOf(req: Request, method: Method, parser?: BodyParser): Promise<unknown> {
  if (method === 'GET' || method === 'DELETE') return undefined;
  // An action without input (activate, refresh) is posted with no body at all.
  if (!req.headers.get('content-type')?.includes('application/json')) return undefined;
  return readJson(req, parseWith(parser ?? anyObject));
}

function forwardedHeaders(req: Request): Record<string, string> {
  const reason = req.headers.get(CHANGE_REASON);
  return reason ? { [CHANGE_REASON]: reason.slice(0, 3000) } : {};
}

const requirement = (access: string | AccessRequirement | null): AccessRequirement | undefined => {
  if (access === null) return undefined;
  return typeof access === 'string' ? { permission: access } : access;
};

const asResult = <T>(result: BackendResult<T>): ApiResult<T> => ({
  data: result.data,
  meta: result.meta,
  message: result.message,
  status: result.status,
});

function isFile(value: unknown): value is ApiSchemas['LendingFile'] {
  const file = value as Partial<ApiSchemas['LendingFile']> | null;
  return (
    typeof file?.content === 'string' &&
    typeof file.filename === 'string' &&
    typeof file.contentType === 'string'
  );
}

/** A file the backend returned in the envelope (base64), as a download. */
function download(file: unknown, correlationId: string): NextResponse {
  if (!isFile(file)) {
    throw new ApiClientError({
      code: 'INVALID_RESPONSE',
      message: 'The server did not return a file.',
      status: 502,
      correlationId,
    });
  }
  return new NextResponse(new Uint8Array(Buffer.from(file.content, 'base64')), {
    status: 200,
    headers: {
      'content-type': file.contentType,
      'content-disposition': `attachment; filename="${file.filename.replace(/["\r\n]/g, '')}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-correlation-id': correlationId,
    },
  });
}

// ── Staff console (AppCore session) ─────────────────────────────────────────

/**
 * A staff endpoint. `access` is the UX-level check (a permission code, a
 * requirement, or null for any signed-in member where the backend decides).
 */
export function staffRoute<K extends LendingOperation>(
  operation: K,
  access: string | AccessRequirement | null,
  options: LendingRouteOptions = {},
) {
  const { method, template } = split(operation);
  return apiRoute<ApiData<K>, Params>(
    { requires: requirement(access) },
    async ({ req, params, api }) => {
      const body = await bodyOf(req, method, options.body);
      const result = await api.request<ApiData<K>>({
        method,
        path: fill(template, params),
        query: queryOf(req, options.query),
        body,
        headers: forwardedHeaders(req),
        timeoutMs: options.timeoutMs,
      });
      return asResult(result);
    },
  );
}

/** A staff endpoint that answers with a file (CSV export, borrower document). */
export function staffFileRoute<K extends LendingOperation>(
  operation: K,
  access: string | AccessRequirement | null,
  options: LendingRouteOptions = {},
) {
  const { template } = split(operation);
  return apiRoute<never, Params>(
    { requires: requirement(access) },
    async ({ req, params, api, correlationId }) => {
      const result = await api.get<unknown>(fill(template, params), {
        query: queryOf(req, options.query),
        timeoutMs: options.timeoutMs ?? 60_000,
      });
      return download(result.data, correlationId);
    },
  );
}

// ── Borrower app (sealed borrower cookie) ───────────────────────────────────

/**
 * A borrower-app endpoint: no staff session; the borrower is whoever the
 * sealed cookie names. A session the backend issues, renews or ends comes back
 * in the envelope's meta and is written to (or removed from) the cookie here —
 * the browser never sees the token.
 */
export function borrowerRoute<K extends LendingOperation>(
  operation: K,
  options: LendingRouteOptions = {},
) {
  const { method, template } = split(operation);
  return publicApiRoute<ApiData<K>, Params>(async ({ req, params, api, correlationId }) => {
    const body = await bodyOf(req, method, options.body);
    const token = await readBorrowerToken();
    const headers: Record<string, string> = token ? { [BORROWER_SESSION_HEADER]: token } : {};
    // The super app may present its token as a header instead of in the body.
    const authorization = req.headers.get('authorization');
    if (authorization) headers['x-lending-authorization'] = authorization.slice(0, 8000);

    let result: BackendResult<ApiData<K>>;
    try {
      result = await api.request<ApiData<K>>({
        method,
        path: fill(template, params),
        query: queryOf(req, options.query),
        body,
        headers,
        timeoutMs: options.timeoutMs,
      });
    } catch (error) {
      // A session the backend no longer accepts is dropped here too.
      if (isApiClientError(error) && error.status === 401 && token) {
        const res = NextResponse.json(error.toEnvelope(new URL(req.url).pathname), { status: 401 });
        res.headers.set('x-correlation-id', error.correlationId ?? correlationId);
        writeBorrowerCookie(res, null);
        return res;
      }
      throw error;
    }

    const { borrowerSession, ...meta } = (result.meta ?? {}) as {
      borrowerSession?: IssuedBorrowerSession | null;
    } & NonNullable<BackendResult<unknown>['meta']>;
    if (borrowerSession === undefined) return asResult(result);
    const res = NextResponse.json(
      {
        success: true,
        data: result.data,
        message: result.message,
        ...(Object.keys(meta).length ? { meta } : {}),
        correlationId,
        timestamp: new Date().toISOString(),
      },
      { status: result.status, headers: { 'x-correlation-id': correlationId } },
    );
    writeBorrowerCookie(res, borrowerSession);
    return res;
  });
}
