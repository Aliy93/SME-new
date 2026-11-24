import { prisma } from '#modules/lending/infrastructure/db.js';
import { requireBorrowerPage } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { buildLoanView } from '#modules/lending/application/loan-view.js';
import { OPEN_LOAN_STATUSES } from '#modules/lending/domain/types.js';

/** Data for (borrower)/loans/page.tsx (the server component's data loading). */
export async function load() {
  const { borrower } = await requireBorrowerPage();
  const [settings, loanRows, applications] = await Promise.all([
    getSettings(),
    prisma.loan.findMany({
      where: { borrowerId: borrower.id },
      include: {
        installments: true,
        product: { select: { name: true } },
        provider: { select: { name: true, colorHex: true, icon: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prisma.loanApplication.findMany({
      where: { borrowerId: borrower.id, status: { in: ['SUBMITTED', 'REJECTED', 'CANCELLED'] } },
      include: {
        product: { select: { name: true } },
        provider: { select: { name: true, colorHex: true, icon: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
    }),
  ]);
  const currency = String(settings['platform.currency'] || 'ETB');
  const loans = loanRows.map((row) => ({ view: buildLoanView(row), provider: row.provider }));
  const open = loans.filter((l) => (OPEN_LOAN_STATUSES as string[]).includes(l.view.status));
  const closed = loans.filter((l) => !(OPEN_LOAN_STATUSES as string[]).includes(l.view.status));
  const owed = open.reduce((sum, l) => sum + l.view.outstanding.total, 0);
  const borrowed = loans.reduce((sum, l) => sum + l.view.principal, 0);
  return { applications, borrowed, closed, currency, loans, open, owed };
}
