import { borrowerView } from '#modules/lending/application/borrower-documents.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { requireBorrowerPage } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { profileChecklist } from '#modules/lending/application/borrower-documents.js';

/** Data for (borrower)/profile/page.tsx (the server component's data loading). */
export async function load() {
  const { borrower } = await requireBorrowerPage();
  const [accounts, settings, grouped, repaid, documents] = await Promise.all([
    prisma.borrowerAccount.findMany({
      where: { borrowerId: borrower.id },
      orderBy: { verifiedAt: 'desc' },
    }),
    getSettings(),
    prisma.loan.groupBy({ by: ['status'], where: { borrowerId: borrower.id }, _count: true }),
    prisma.loan.aggregate({ where: { borrowerId: borrower.id }, _sum: { principalAmount: true } }),
    profileChecklist(borrower.id),
  ]);
  const support = String(settings['platform.supportPhone'] || '');
  const currency = String(settings['platform.currency'] || 'ETB');
  const borrowed = Number(repaid._sum.principalAmount ?? 0);
  const documentItems = documents.map(borrowerView);
  return { accounts, borrowed, borrower, currency, documentItems, documents, grouped, support };
}
