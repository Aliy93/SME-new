import { prisma } from '#modules/lending/infrastructure/db.js';
import {
  handle,
  isBorrowerFailure,
  requireBorrower,
} from '#modules/lending/presentation/http/api.js';
import { buildLoanView } from '#modules/lending/application/loan-view.js';

export async function GET() {
  const ctx = await requireBorrower();
  if (isBorrowerFailure(ctx)) return ctx.response;
  return handle(async () => {
    const loans = await prisma.loan.findMany({
      where: { borrowerId: ctx.borrower.id },
      include: {
        installments: true,
        product: { select: { name: true } },
        provider: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return { loans: loans.map((l) => buildLoanView(l)) };
  });
}
