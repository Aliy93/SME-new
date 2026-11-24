import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { buildLoanView } from '#modules/lending/application/loan-view.js';
import {
  borrowerKnownToProvider,
  visibleDocumentsWhere,
} from '#modules/lending/application/borrower-documents.js';

/** Data for admin/borrowers/[id]/page.tsx (the server component's data loading). */
export async function load({ params }: { params: Promise<{ id: string }> }) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const { id } = await params;
  const scope = user.providerId ? { providerId: user.providerId } : {};
  const borrower = await prisma.borrower.findUnique({
    where: { id },
    include: {
      accounts: { orderBy: { verifiedAt: 'desc' } },
      loans: {
        where: scope,
        include: {
          installments: true,
          product: { select: { name: true } },
          provider: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      },
      applications: {
        where: scope,
        include: { product: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      },
    },
  });
  if (!borrower) notFound();
  if (user.providerId && !(await borrowerKnownToProvider(prisma, borrower.id, user.providerId)))
    notFound();
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  const dataRows = await prisma.borrowerDataRow.findMany({
    where: {
      borrowerKey: borrower.phoneNumber,
      ...(user.providerId ? { config: { providerId: user.providerId } } : {}),
    },
    include: { config: { select: { name: true, provider: { select: { name: true } } } } },
  });
  const loans = borrower.loans.map((l) => buildLoanView(l));
  const documents = await prisma.borrowerDocument.findMany({
    where: {
      borrowerId: borrower.id,
      status: { in: ['PENDING', 'APPROVED', 'REJECTED'] },
      ...visibleDocumentsWhere(user),
    },
    include: { documentType: { select: { name: true, provider: { select: { name: true } } } } },
    orderBy: [{ documentTypeId: 'asc' }, { version: 'desc' }],
  });
  const canBlock = hasPermission(user, 'borrowers', 'update') && !user.providerId;
  return { borrower, canBlock, currency, dataRows, documents, loans };
}
