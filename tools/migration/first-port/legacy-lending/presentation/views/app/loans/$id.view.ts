import { buildRepaymentView } from '#modules/lending/application/loan-view.js';
import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { requireBorrowerPage } from '#modules/lending/presentation/views/view-context.js';
import { buildLoanView } from '#modules/lending/application/loan-view.js';

/** Data for (borrower)/loans/[id]/page.tsx (the server component's data loading). */
export async function load({ params }: { params: Promise<{ id: string }> }) {
  const { borrower, session } = await requireBorrowerPage();
  const { id } = await params;
  const loan = await prisma.loan.findFirst({
    where: { id, borrowerId: borrower.id },
    include: {
      installments: true,
      product: { select: { name: true } },
      provider: { select: { name: true, colorHex: true, icon: true } },
      repayments: { orderBy: { receivedAt: 'desc' }, take: 30 },
    },
  });
  if (!loan) notFound();
  const v = buildLoanView(loan);
  const c = v.currency;
  const repaidShare =
    v.principal > 0 ? Math.min(100, Math.round((v.lifetime.principalPaid / v.principal) * 100)) : 0;
  const isTest = Boolean(session.isTest);
  const repaymentViews = Object.fromEntries(
    loan.repayments.map((r) => [r.id, buildRepaymentView(r)]),
  );
  return { c, isTest, loan, repaidShare, repaymentViews, v };
}
