import {
  type EndpointRequest,
  EndpointResponse,
} from '#modules/lending/presentation/http/endpoint.js';
import { clientMeta, readJsonBody } from '#modules/lending/presentation/http/api.js';
import { consumeRateLimit } from '#modules/lending/infrastructure/rate-limit.js';
import { addressKey } from '#modules/lending/presentation/http/request-context.js';
import { processGatewayCallback } from '#modules/lending/application/payments.js';

/** Super-app payment gateway callback. See `processGatewayCallback` for the checks, in order. */
export async function POST(req: EndpointRequest) {
  const limit = consumeRateLimit('paymentCallback', addressKey(req.headers));
  if (!limit.ok) {
    return EndpointResponse.json(
      { message: 'Too many requests.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSeconds) } },
    );
  }
  const body = await readJsonBody(req);
  if (body instanceof EndpointResponse) return body;
  const result = await processGatewayCallback(
    body,
    req.headers.get('authorization'),
    clientMeta(req),
  );
  return EndpointResponse.json({ message: result.message }, { status: result.httpStatus });
}
