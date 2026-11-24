import 'server-only';
import { NextResponse } from 'next/server';
import type { BackendClient, BackendResult } from '@/infrastructure/api/backend-client';
import { ApiClientError } from '@/shared/errors/api-client-error';

/**
 * Forwarding helpers shared by the lending BFF routes (lending.routes.ts) and
 * the machine routes (machine-routes.ts): the request body as the backend
 * receives it, files as downloads, and the backend call itself.
 */

export type LendingParams = { path?: string[] };

const MAX_BODY_BYTES = 10 * 1024 * 1024;

function badRequest(message: string, status = 400): ApiClientError {
  return new ApiClientError({
    code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
    message,
    status,
  });
}

/** The request body as the backend receives it: JSON, or a multipart upload as JSON. */
export async function forwardBody(req: Request): Promise<unknown> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const declared = Number(req.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw badRequest('Request body is too large.', 413);
  }
  const type = req.headers.get('content-type') ?? '';
  if (type.includes('multipart/form-data')) {
    const form = await req.formData().catch(() => null);
    if (!form) throw badRequest('Upload the file as multipart form data.');
    const fields: Record<string, string> = {};
    const files: Record<string, { name: string; type: string; content: string }> = {};
    for (const [name, value] of form.entries()) {
      if (typeof value === 'string') fields[name] = value;
      else {
        files[name] = {
          name: value.name,
          type: value.type,
          content: Buffer.from(await value.arrayBuffer()).toString('base64'),
        };
      }
    }
    return { __form: { fields, files } };
  }
  const text = await req.text().catch(() => '');
  if (!text) return undefined;
  if (text.length > MAX_BODY_BYTES) throw badRequest('Request body is too large.', 413);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw badRequest('Request body is not valid JSON.');
  }
}

/** A file the backend returned, as a download. */
export function fileResponse(
  result: BackendResult<unknown>,
  correlationId: string,
): NextResponse | null {
  if (result.meta?.download !== true) return null;
  const file = (result.data as { file: { filename: string; contentType: string; content: string } })
    .file;
  return new NextResponse(new Uint8Array(Buffer.from(file.content, 'base64')), {
    status: result.status,
    headers: {
      'content-type': file.contentType,
      'content-disposition': `attachment; filename="${file.filename.replace(/["\r\n]/g, '')}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-correlation-id': correlationId,
    },
  });
}

export function backendPath(area: string, req: Request, params: LendingParams): string {
  const rest = (params.path ?? []).map(encodeURIComponent).join('/');
  const search = new URL(req.url).search;
  return `/lending/${area}${rest ? `/${rest}` : ''}${search}`;
}

export function forward(
  client: BackendClient,
  req: Request,
  path: string,
  body: unknown,
  init: { accessToken?: string; headers?: Record<string, string> } = {},
): Promise<BackendResult<unknown>> {
  const method = req.method.toUpperCase() as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  // The query is part of `path`; uploads and reports can take longer than a normal call.
  return client.request<unknown>({
    method,
    path,
    body,
    ...init,
    timeoutMs: 60_000,
    retries: method === 'GET' ? 2 : 0,
  });
}
