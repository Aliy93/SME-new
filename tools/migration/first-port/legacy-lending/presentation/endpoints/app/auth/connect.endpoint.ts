import {
  type EndpointRequest,
  EndpointResponse,
} from '#modules/lending/presentation/http/endpoint.js';
import {
  clientMeta,
  handle,
  readJsonBody,
  tooManyRequests,
} from '#modules/lending/presentation/http/api.js';
import { connectBorrower } from '#modules/lending/application/borrower-connect.js';
import { issueBorrowerSession } from '#modules/lending/presentation/http/call-context.js';
import { consumeRateLimit } from '#modules/lending/infrastructure/rate-limit.js';
import { addressKey } from '#modules/lending/presentation/http/request-context.js';

/** Exchanges the super-app token for a borrower session (the BFF keeps it in its cookie). */
export async function POST(req: EndpointRequest) {
  const limit = consumeRateLimit('sessionExchange', addressKey(req.headers));
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const body = await readJsonBody<{ superAppToken?: string }>(req);
  if (body instanceof EndpointResponse) return body;

  return handle(async () => {
    const token = String(body.superAppToken || req.headers.get('authorization') || '');
    const result = await connectBorrower(token, clientMeta(req));
    issueBorrowerSession(result.session);
    return { ok: true, isNew: result.isNew };
  });
}
