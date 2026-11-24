import { listSummaries } from '#modules/lending/application/eligibility-lists.js';
import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { productFormDocumentOptions } from '#modules/lending/application/document-type-options.js';

/** Data for admin/products/new/page.tsx (the server component's data loading). */
export async function load() {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  if (!hasPermission(user, 'products', 'create')) notFound();
  const providers = await prisma.loanProvider.findMany({
    where: user.providerId ? { id: user.providerId } : {},
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  const docOptions = await productFormDocumentOptions(providers.map((p) => p.id));
  const lists = await listSummaries({ providerId: { in: providers.map((p) => p.id) } });
  return { docOptions, lists, providers };
}
