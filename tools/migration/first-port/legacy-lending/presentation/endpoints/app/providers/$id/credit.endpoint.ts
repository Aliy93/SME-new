import type { EndpointRequest } from '#modules/lending/presentation/http/endpoint.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import {
  handle,
  isBorrowerFailure,
  requireBorrower,
  tooManyRequests,
  ApiError,
} from '#modules/lending/presentation/http/api.js';
import { providerCredit } from '#modules/lending/application/provider-credit.js';
import { consumeRateLimit } from '#modules/lending/infrastructure/rate-limit.js';

/**
 * A provider's offer to the signed-in borrower: their limit, what is left of
 * it, and every product with its own decision.
 *
 * The home screen calls this when the borrower taps a provider, so switching
 * between providers costs one request each rather than one per product.
 */
export async function GET(_req: EndpointRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireBorrower();
  if (isBorrowerFailure(ctx)) return ctx.response;
  const limit = consumeRateLimit('eligibility', ctx.borrower.id);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const { id } = await params;
  return handle(async () => {
    const provider = await prisma.loanProvider.findFirst({
      where: { id, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!provider) throw new ApiError(404, 'Lender not found.');
    return providerCredit(ctx.borrower, id);
  });
}
