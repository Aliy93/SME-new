import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { getSettings } from '#modules/lending/application/settings.js';

/** Data for admin/providers/page.tsx (the server component's data loading). */
export async function load() {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  const providers = await prisma.loanProvider.findMany({
    where: user.providerId ? { id: user.providerId } : {},
    orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    include: {
      _count: { select: { products: true } },
      accounts: {
        where: { systemKey: { in: ['CASH', 'LOANS_RECEIVABLE'] } },
        select: { systemKey: true, balance: true },
      },
    },
  });
  const canCreate = hasPermission(user, 'providers', 'create') && !user.providerId;
  return { canCreate, currency, providers };
}
