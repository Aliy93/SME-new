import type { EndpointRequest } from '#modules/lending/presentation/http/endpoint.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import {
  ApiError,
  handle,
  isBorrowerFailure,
  requireBorrower,
} from '#modules/lending/presentation/http/api.js';
import { buildLoanView, buildRepaymentView } from '#modules/lending/application/loan-view.js';

export async function GET(_req: EndpointRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireBorrower();
  if (isBorrowerFailure(ctx)) return ctx.response;
  const { id } = await params;
  return handle(async () => {
    const loan = await prisma.loan.findFirst({
      where: { id, borrowerId: ctx.borrower.id },
      include: {
        installments: true,
        product: { select: { name: true } },
        provider: { select: { name: true } },
        repayments: { orderBy: { receivedAt: 'desc' } },
      },
    });
    if (!loan) throw new ApiError(404, 'Loan not found.');
    return { loan: buildLoanView(loan), repayments: loan.repayments.map(buildRepaymentView) };
  });
}
