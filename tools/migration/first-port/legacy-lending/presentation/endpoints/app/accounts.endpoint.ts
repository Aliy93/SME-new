import { type EndpointRequest } from '#modules/lending/presentation/http/endpoint.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import {
  ApiError,
  clientMeta,
  handle,
  isBorrowerFailure,
  requireBorrower,
  tooManyRequests,
} from '#modules/lending/presentation/http/api.js';
import { consumeRateLimit } from '#modules/lending/infrastructure/rate-limit.js';
import {
  CoreBankingError,
  fetchCustomerAccounts,
} from '#modules/lending/infrastructure/integrations/core-banking.js';
import { applyAccountLookup } from '#modules/lending/application/bank-accounts.js';

export async function GET() {
  const ctx = await requireBorrower();
  if (isBorrowerFailure(ctx)) return ctx.response;
  return handle(async () => ({
    accounts: await prisma.borrowerAccount.findMany({
      where: { borrowerId: ctx.borrower.id },
      select: { accountNumber: true, accountName: true, source: true, verifiedAt: true },
      orderBy: { verifiedAt: 'desc' },
    }),
  }));
}

/**
 * Refreshes the borrower's verified accounts, and the name on them, from core
 * banking — looked up by the phone number in their session, never by a number
 * the client sends.
 */
export async function POST(req: EndpointRequest) {
  const ctx = await requireBorrower();
  if (isBorrowerFailure(ctx)) return ctx.response;
  const limit = consumeRateLimit('accountLookup', ctx.borrower.id);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  return handle(async () => {
    let result;
    try {
      result = await fetchCustomerAccounts(ctx.borrower.phoneNumber);
    } catch (error) {
      console.error('[accounts] lookup failed', error);
      if (error instanceof CoreBankingError)
        throw new ApiError(
          502,
          'We could not reach the bank to load your accounts. Please try again.',
        );
      throw error;
    }
    const { fullName } = await applyAccountLookup(ctx.borrower, result, {
      reason: 'BORROWER_REFRESH',
      ...clientMeta(req),
    });
    return {
      fullName,
      accounts: result.accounts.map((a) => ({
        accountNumber: a.accountNumber,
        accountName: a.accountName,
      })),
    };
  });
}
