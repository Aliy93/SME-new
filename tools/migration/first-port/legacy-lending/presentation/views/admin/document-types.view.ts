import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';

/** Data for admin/document-types/page.tsx (the server component's data loading). */
export async function load() {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const providerScope = user.providerId ? { id: user.providerId } : {};
  const [types, providers, products, pending] = await Promise.all([
    prisma.documentType.findMany({
      where: user.providerId ? { OR: [{ scope: 'GLOBAL' }, { providerId: user.providerId }] } : {},
      include: {
        provider: { select: { name: true } },
        _count: { select: { documents: { where: { status: 'APPROVED' } } } },
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.loanProvider.findMany({
      where: providerScope,
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.loanProduct.findMany({
      where: user.providerId ? { providerId: user.providerId } : {},
      select: { name: true, status: true, documentTypeIds: true },
    }),
    prisma.pendingChange.count({
      where: {
        entityType: 'DocumentType',
        status: 'PENDING',
        ...(user.providerId ? { providerId: user.providerId } : {}),
      },
    }),
  ]);
  const canCreate = hasPermission(user, 'document-types', 'create');
  const canUpdate = hasPermission(user, 'document-types', 'update');
  const bank = types.filter((t) => t.scope === 'GLOBAL');
  const own = types.filter((t) => t.scope === 'PRODUCT');
  return { bank, canCreate, canUpdate, own, pending, products, providers, types, user };
}
