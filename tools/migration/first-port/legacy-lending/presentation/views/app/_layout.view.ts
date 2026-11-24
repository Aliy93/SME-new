import { prisma } from '#modules/lending/infrastructure/db.js';
import { requireBorrowerPage } from '#modules/lending/presentation/views/view-context.js';
import { OPEN_LOAN_STATUSES } from '#modules/lending/domain/types.js';

/** Data for (borrower)/layout.tsx (the server component's data loading). */
export async function load() {
  const { session, borrower } = await requireBorrowerPage();
  const openLoans = await prisma.loan.count({
    where: { borrowerId: borrower.id, status: { in: OPEN_LOAN_STATUSES } },
  });
  return { openLoans, session };
}
