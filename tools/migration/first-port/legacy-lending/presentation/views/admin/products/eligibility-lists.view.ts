import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { listSummaries } from '#modules/lending/application/eligibility-lists.js';

/** Data for admin/products/eligibility-lists/page.tsx (the server component's data loading). */
export async function load({ searchParams }: { searchParams: Promise<{ providerId?: string }> }) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const providers = await prisma.loanProvider.findMany({
    where: user.providerId ? { id: user.providerId } : {},
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  const providerId =
    user.providerId ??
    (providers.some((p) => p.id === params.providerId) ? params.providerId! : providers[0]?.id);
  if (!providerId) {
    return { __early: 0 as const };
  }
  const [lists, products] = await Promise.all([
    listSummaries({ providerId }),
    prisma.loanProduct.findMany({
      where: { providerId, eligibilityListId: { not: null } },
      select: { id: true, name: true, eligibilityListId: true },
      orderBy: { name: 'asc' },
    }),
  ]);
  const canCreate = hasPermission(user, 'products', 'create');
  const canUpdate = hasPermission(user, 'products', 'update');
  const canDelete = hasPermission(user, 'products', 'delete');
  return { canCreate, canDelete, canUpdate, lists, products, providerId, providers, user };
}
