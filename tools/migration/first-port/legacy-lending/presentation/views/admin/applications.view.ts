import type { Prisma } from '#generated/prisma/client.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { normalizePhone } from '#modules/lending/domain/format.js';
import { APPLICATION_STATUSES } from '#modules/lending/domain/types.js';

/** Data for admin/applications/page.tsx (the server component's data loading). */
export async function load({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string; page?: string }>;
}) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const status = params.status ?? 'SUBMITTED';
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  const where: Prisma.LoanApplicationWhereInput = {
    ...(user.providerId ? { providerId: user.providerId } : {}),
    ...((APPLICATION_STATUSES as readonly string[]).includes(status) ? { status } : {}),
  };
  const q = params.q?.trim();
  if (q) {
    where.OR = [
      { applicationNo: { contains: q } },
      { borrower: { phoneNumber: { contains: normalizePhone(q) || q } } },
      { borrower: { fullName: { contains: q } } },
    ];
  }
  const [applications, total] = await Promise.all([
    prisma.loanApplication.findMany({
      where,
      include: {
        borrower: { select: { fullName: true, phoneNumber: true, isNpl: true } },
        product: { select: { name: true, requiresReview: true } },
        provider: { select: { name: true } },
      },
      orderBy: { createdAt: status === 'SUBMITTED' ? 'asc' : 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.loanApplication.count({ where }),
  ]);
  return { applications, currency, page, pageSize, params, status, total, user };
}
