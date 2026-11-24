import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';

/** Data for admin/taxes/page.tsx (the server component's data loading). */
export async function load() {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const [taxes, pending] = await Promise.all([
    prisma.taxRule.findMany({ orderBy: { name: 'asc' } }),
    prisma.pendingChange.count({ where: { entityType: 'TaxRule', status: 'PENDING' } }),
  ]);
  const canCreate = hasPermission(user, 'taxes', 'create') && !user.providerId;
  const canUpdate = hasPermission(user, 'taxes', 'update') && !user.providerId;
  return { canCreate, canUpdate, pending, taxes };
}
