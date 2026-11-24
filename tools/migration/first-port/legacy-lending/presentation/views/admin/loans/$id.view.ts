import { buildRepaymentView } from '#modules/lending/application/loan-view.js';
import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { buildLoanView } from '#modules/lending/application/loan-view.js';

/** Data for admin/loans/[id]/page.tsx (the server component's data loading). */
export async function load({ params }: { params: Promise<{ id: string }> }) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const { id } = await params;
  const loan = await prisma.loan.findUnique({
    where: { id },
    include: {
      installments: true,
      product: { select: { name: true } },
      provider: { select: { name: true } },
      borrower: { select: { id: true, phoneNumber: true, fullName: true, isNpl: true } },
      application: { select: { id: true, applicationNo: true } },
      repayments: { orderBy: { receivedAt: 'desc' } },
      disbursements: { orderBy: { attemptNo: 'desc' } },
      journals: {
        orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
        take: 200,
        include: { lines: { include: { account: { select: { code: true, name: true } } } } },
      },
    },
  });
  if (!loan || (user.providerId && loan.providerId !== user.providerId)) notFound();
  const view = buildLoanView(loan);
  const c = view.currency;
  const pending = await prisma.pendingChange.findMany({
    where: {
      status: 'PENDING',
      OR: [
        { entityId: loan.id },
        { entityId: { in: loan.repayments.map((r) => r.id) } },
        { entityId: { in: loan.disbursements.map((d) => d.id) } },
      ],
    },
    select: { id: true, summary: true },
  });
  const canRepay = hasPermission(user, 'repayments', 'create') && view.status === 'ACTIVE';
  const canWriteOff = hasPermission(user, 'loans', 'update') && view.status === 'ACTIVE';
  const canRefund = hasPermission(user, 'loans', 'update') && view.credit > 0;
  const canReverse = hasPermission(user, 'repayments', 'update');
  const cards = [
    { label: 'Owed today', value: view.outstanding.total, strong: true },
    { label: 'Principal', value: view.outstanding.principal },
    { label: 'Interest', value: view.outstanding.interest },
    { label: 'Service fee', value: view.outstanding.fee },
    { label: 'Penalty', value: view.outstanding.penalty },
    { label: 'Tax', value: view.outstanding.tax },
  ];
  const repaymentViews = Object.fromEntries(
    loan.repayments.map((r) => [r.id, buildRepaymentView(r)]),
  );
  return {
    c,
    canRefund,
    canRepay,
    canReverse,
    canWriteOff,
    cards,
    loan,
    pending,
    repaymentViews,
    user,
    view,
  };
}
