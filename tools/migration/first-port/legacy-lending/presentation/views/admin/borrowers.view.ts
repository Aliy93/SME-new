import type { Prisma } from '#generated/prisma/client.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { normalizePhone } from '#modules/lending/domain/format.js';

/** Data for admin/borrowers/page.tsx (the server component's data loading). */
export async function load({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; npl?: string; status?: string; page?: string }>;
}) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const where: Prisma.BorrowerWhereInput = {
    // Provider staff see borrowers who have dealt with their provider.
    ...(user.providerId ? { applications: { some: { providerId: user.providerId } } } : {}),
    ...(params.npl === '1' ? { isNpl: true } : {}),
    ...(['ACTIVE', 'BLOCKED'].includes(params.status ?? '') ? { status: params.status } : {}),
  };
  const q = params.q?.trim();
  if (q)
    where.OR = [
      { phoneNumber: { contains: normalizePhone(q) || q } },
      { fullName: { contains: q } },
    ];
  const [borrowers, total] = await Promise.all([
    prisma.borrower.findMany({
      where,
      include: {
        _count: { select: { loans: true } },
        loans: {
          where: { status: 'ACTIVE', ...(user.providerId ? { providerId: user.providerId } : {}) },
          select: { daysPastDue: true },
        },
      },
      orderBy: { lastSeenAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.borrower.count({ where }),
  ]);
  return { borrowers, page, pageSize, params, total };
}
