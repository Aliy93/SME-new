import type { Prisma } from '#generated/prisma/client.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { LOAN_STATUSES } from '#modules/lending/domain/types.js';
import { normalizePhone } from '#modules/lending/domain/format.js';

/** Data for admin/loans/page.tsx (the server component's data loading). */
export async function load({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    providerId?: string;
    q?: string;
    overdue?: string;
    page?: string;
  }>;
}) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const settings = await getSettings();
  const currency = String(settings['platform.currency'] || 'ETB');
  const where: Prisma.LoanWhereInput = {
    ...(user.providerId
      ? { providerId: user.providerId }
      : params.providerId
        ? { providerId: params.providerId }
        : {}),
    ...(params.status && (LOAN_STATUSES as readonly string[]).includes(params.status)
      ? { status: params.status }
      : {}),
    ...(params.overdue === '1' ? { daysPastDue: { gt: 0 }, status: 'ACTIVE' } : {}),
  };
  const q = params.q?.trim();
  if (q) {
    where.OR = [
      { loanNumber: { contains: q } },
      { borrower: { phoneNumber: { contains: normalizePhone(q) || q } } },
      { borrower: { fullName: { contains: q } } },
    ];
  }
  const [loans, total, providers] = await Promise.all([
    prisma.loan.findMany({
      where,
      include: {
        borrower: { select: { phoneNumber: true, fullName: true } },
        product: { select: { name: true } },
        provider: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.loan.count({ where }),
    user.providerId
      ? []
      : prisma.loanProvider.findMany({
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
        }),
  ]);
  return { currency, loans, page, pageSize, params, providers, total, user };
}
