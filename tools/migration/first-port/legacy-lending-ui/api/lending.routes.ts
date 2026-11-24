import 'server-only';
import { NextResponse } from 'next/server';
import { apiRoute, publicApiRoute, type ApiResult } from '@/features/auth/api/api-route';
import type { BackendResult, BoundBackendClient } from '@/infrastructure/api/backend-client';
import { isApiClientError } from '@/shared/errors/api-client-error';
import {
  BORROWER_SESSION_HEADER,
  readBorrowerToken,
  writeBorrowerCookie,
  type IssuedBorrowerSession,
} from './borrower-cookie';
import {
  backendPath,
  fileResponse,
  forward,
  forwardBody,
  type LendingParams,
} from './lending-proxy';

/**
 * The lending BFF for the browser (Next.js API routes → NestJS `/lending/...`).
 *
 *   /api/admin/*   staff      AppCore session  → /lending/admin/*
 *   /api/app/*     borrowers  borrower cookie  → /lending/app/*
 *
 * Built on AppCore's route factories, so they get its CSRF and Origin checks,
 * session handling, correlation ids, logging and response envelope. The lending
 * screens were written against plain JSON (`{ error, field }` on failure); the
 * browser helper `lendingFetch` (lib/lending-fetch.ts) unwraps the envelope for
 * them, so they moved unchanged. Files (CSV exports, documents) are returned as
 * downloads. The backend decides every permission.
 *
 * The machine endpoints (scheduler, payment gateway) are in machine-routes.ts.
 */

type Params = LendingParams;
const asResult = (result: BackendResult<unknown>): ApiResult<unknown> => ({
  data: result.data,
  message: result.message,
  status: result.status,
});

/** /api/admin/* — the staff console (any signed-in member; the backend checks the module). */
export const adminRoute = apiRoute<unknown, Params>(
  {},
  async ({ req, params, api, correlationId }) => {
    const body = await forwardBody(req);
    const result = await forwardAsStaff(req, backendPath('admin', req, params), body, api);
    return fileResponse(result, correlationId) ?? asResult(result);
  },
);

/** Calls the backend with the staff member's token (the bound client carries it). */
function forwardAsStaff(
  req: Request,
  path: string,
  body: unknown,
  api: BoundBackendClient,
): Promise<BackendResult<unknown>> {
  const init = { timeoutMs: 60_000, retries: req.method === 'GET' ? 2 : 0 };
  switch (req.method.toUpperCase()) {
    case 'GET':
      return api.get(path, init);
    case 'POST':
      return api.post(path, body, init);
    case 'PUT':
      return api.put(path, body, init);
    case 'PATCH':
      return api.patch(path, body, init);
    default:
      return api.delete(path, init);
  }
}

/** /api/app/* — the borrower app; the borrower is whoever the sealed cookie names. */
export const borrowerRoute = publicApiRoute<unknown, Params>(
  async ({ req, params, api, correlationId }) => {
    const body = await forwardBody(req);
    const token = await readBorrowerToken();
    const headers: Record<string, string> = token ? { [BORROWER_SESSION_HEADER]: token } : {};
    // The super app may present its token as a header instead of in the body.
    const authorization = req.headers.get('authorization');
    if (authorization) headers['x-lending-authorization'] = authorization;

    let result: BackendResult<unknown>;
    try {
      result = await forward(api, req, backendPath('app', req, params), body, { headers });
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

    const file = fileResponse(result, correlationId);
    if (file) return file;
    const issued = result.meta?.borrowerSession as IssuedBorrowerSession | null | undefined;
    if (issued === undefined) return asResult(result);
    // Sign-in, renewal or sign-out: answer with the envelope and set the cookie.
    const res = NextResponse.json(
      {
        success: true,
        data: result.data,
        message: result.message,
        correlationId,
        timestamp: new Date().toISOString(),
      },
      { status: result.status, headers: { 'x-correlation-id': correlationId } },
    );
    writeBorrowerCookie(res, issued);
    return res;
  },
);
