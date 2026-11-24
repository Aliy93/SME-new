import {
  type EndpointRequest,
  EndpointResponse,
} from '#modules/lending/presentation/http/endpoint.js';
import {
  handle,
  isBorrowerFailure,
  jsonError,
  readJsonBody,
  requireBorrower,
} from '#modules/lending/presentation/http/api.js';
import { parseUserAmount } from '#modules/lending/domain/money.js';
import { quoteForProduct } from '#modules/lending/application/product-view.js';

export async function POST(req: EndpointRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireBorrower();
  if (isBorrowerFailure(ctx)) return ctx.response;
  const body = await readJsonBody<{ amount?: unknown }>(req);
  if (body instanceof EndpointResponse) return body;
  const amount = parseUserAmount(body.amount);
  if (amount === null) return jsonError('Enter a valid amount.', 400, { field: 'amount' });
  const { id } = await params;
  return handle(() => quoteForProduct(id, amount, { activeOnly: true }));
}
