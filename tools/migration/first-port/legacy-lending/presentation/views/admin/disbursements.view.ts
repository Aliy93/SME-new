import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { DISBURSEMENT_STATUSES } from '#modules/lending/domain/types.js';

/** Data for admin/disbursements/page.tsx (the server component's data loading). */
export async function load({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const status = (DISBURSEMENT_STATUSES as readonly string[]).includes(params.status ?? '')
    ? params.status!
    : undefined;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const settings = await getSettings();
  const currency = String(settings['platform.currency'] || 'ETB');
  const scope = user.providerId ? { loan: { providerId: user.providerId } } : {};
  const where = { ...scope, ...(status ? { status } : {}) };
  const [attempts, total, counts] = await Promise.all([
    prisma.disbursementAttempt.findMany({
      where,
      include: {
        loan: {
          select: {
            id: true,
            loanNumber: true,
            status: true,
            maturityDate: true,
            borrower: { select: { fullName: true, phoneNumber: true } },
            provider: { select: { name: true, fundingAccountNo: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.disbursementAttempt.count({ where }),
    prisma.disbursementAttempt.groupBy({ by: ['status'], where: scope, _count: true }),
  ]);
  const canUpdate = hasPermission(user, 'disbursements', 'update');
  return { attempts, canUpdate, counts, currency, page, pageSize, settings, status, total, user };
}
