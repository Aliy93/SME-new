import { prisma } from '#modules/lending/infrastructure/db.js';
import { requireBorrowerPage } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { buildLoanView } from '#modules/lending/application/loan-view.js';
import { borrowerPhoneNumbers } from '#modules/lending/application/borrower-identity.js';
import { visibleToBorrower } from '#modules/lending/application/eligibility-lists.js';
import { centsToNumber, toCents } from '#modules/lending/domain/money.js';

/** Data for (borrower)/home/page.tsx (the server component's data loading). */
export async function load({ searchParams }: { searchParams: Promise<{ lender?: string }> }) {
  const { borrower } = await requireBorrowerPage();
  const { lender } = await searchParams;
  const numbers = await borrowerPhoneNumbers(prisma, borrower);
  const [settings, providers, loanRows, applications, accounts] = await Promise.all([
    getSettings(),
    // A lender with nothing this borrower may see is not shown at all.
    prisma.loanProvider.findMany({
      where: {
        status: 'ACTIVE',
        products: { some: { status: 'ACTIVE', ...visibleToBorrower(numbers) } },
      },
      select: { id: true, name: true, colorHex: true, icon: true },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.loan.findMany({
      where: { borrowerId: borrower.id, status: { in: ['ACTIVE', 'PENDING_DISBURSEMENT'] } },
      include: {
        installments: true,
        product: { select: { name: true } },
        provider: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.loanApplication.findMany({
      where: { borrowerId: borrower.id, status: 'SUBMITTED' },
      select: {
        id: true,
        providerId: true,
        requestedAmount: true,
        product: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.borrowerAccount.findMany({
      where: { borrowerId: borrower.id },
      select: { accountNumber: true, accountName: true },
      orderBy: { verifiedAt: 'desc' },
    }),
  ]);
  const loans = loanRows.map((row) => ({ ...buildLoanView(row), providerId: row.providerId }));
  const rail = providers.map((provider) => ({
    ...provider,
    openLoans: loans.filter((loan) => loan.providerId === provider.id).length,
  }));
  const pending = applications.map((application) => ({
    id: application.id,
    productName: application.product.name,
    providerId: application.providerId,
    amount: centsToNumber(toCents(application.requestedAmount)),
  }));
  return { accounts, borrower, lender, loans, pending, rail, settings };
}
