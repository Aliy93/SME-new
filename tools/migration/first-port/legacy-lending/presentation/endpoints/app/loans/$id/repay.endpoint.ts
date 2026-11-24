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
  tooManyRequests,
} from '#modules/lending/presentation/http/api.js';
import { parseUserAmount } from '#modules/lending/domain/money.js';
import { consumeRateLimit } from '#modules/lending/infrastructure/rate-limit.js';
import { startWalletRepayment } from '#modules/lending/application/payments.js';

export async function POST(req: EndpointRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireBorrower();
  if (isBorrowerFailure(ctx)) return ctx.response;
  const limit = consumeRateLimit('paymentInitiation', ctx.borrower.id);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const body = await readJsonBody<{ amount?: unknown }>(req);
  if (body instanceof EndpointResponse) return body;
  const amount = parseUserAmount(body.amount);
  if (amount === null) return jsonError('Enter a valid amount.', 400, { field: 'amount' });

  const { id } = await params;
  return handle(() =>
    startWalletRepayment({
      borrower: ctx.borrower,
      superAppToken: ctx.session.superAppToken,
      isTest: Boolean(ctx.session.isTest),
      loanId: id,
      amount,
    }),
  );
}
