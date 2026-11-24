import type { Prisma } from '#generated/prisma/client.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { normalizePhone } from '#modules/lending/domain/format.js';
import { BORROWER_DOCUMENT_STATUSES } from '#modules/lending/domain/types.js';

/** Data for admin/documents/page.tsx (the server component's data loading). */
export async function load({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; owner?: string; q?: string; page?: string }>;
}) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const status = params.status ?? 'PENDING';
  const owner = user.providerId ? 'mine' : (params.owner ?? 'bank');
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const where: Prisma.BorrowerDocumentWhereInput = {
    ...(user.providerId
      ? { providerId: user.providerId }
      : owner === 'bank'
        ? { providerId: null }
        : owner === 'providers'
          ? { providerId: { not: null } }
          : {}),
    ...((BORROWER_DOCUMENT_STATUSES as readonly string[]).includes(status) ? { status } : {}),
  };
  const q = params.q?.trim();
  if (q) {
    where.borrower = {
      OR: [{ phoneNumber: { contains: normalizePhone(q) || q } }, { fullName: { contains: q } }],
    };
  }
  const oldestFirst = status === 'PENDING';
  const [borrowerPage, total] = await Promise.all([
    prisma.borrowerDocument.groupBy({
      by: ['borrowerId'],
      where,
      orderBy: [
        oldestFirst ? { _min: { submittedAt: 'asc' } } : { _max: { submittedAt: 'desc' } },
        { borrowerId: 'asc' },
      ],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.borrower.count({ where: { documents: { some: where } } }),
  ]);
  const documents = borrowerPage.length
    ? await prisma.borrowerDocument.findMany({
        where: { ...where, borrowerId: { in: borrowerPage.map((b) => b.borrowerId) } },
        include: {
          borrower: { select: { id: true, fullName: true, phoneNumber: true } },
          documentType: { select: { name: true, provider: { select: { name: true } } } },
        },
        orderBy: [{ submittedAt: oldestFirst ? 'asc' : 'desc' }, { documentType: { name: 'asc' } }],
      })
    : [];
  const borrowers = borrowerPage
    .map((b) => documents.filter((d) => d.borrowerId === b.borrowerId))
    .filter((docs) => docs.length > 0);
  const approvedSiblings = documents.length
    ? await prisma.borrowerDocument.findMany({
        where: {
          status: 'APPROVED',
          OR: documents.map((d) => ({
            borrowerId: d.borrowerId,
            documentTypeId: d.documentTypeId,
          })),
        },
        select: { borrowerId: true, documentTypeId: true },
      })
    : [];
  const canDecide = hasPermission(user, 'documents', 'approve');
  return {
    approvedSiblings,
    borrowers,
    canDecide,
    documents,
    owner,
    page,
    pageSize,
    params,
    status,
    total,
    user,
  };
}
