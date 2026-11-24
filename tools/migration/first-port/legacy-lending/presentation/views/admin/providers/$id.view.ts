import { providerFormValues } from '#modules/lending/application/catalog.js';
import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { fundPosition } from '#modules/lending/application/loan-service.js';

/** Data for admin/providers/[id]/page.tsx (the server component's data loading). */
export async function load({ params }: { params: Promise<{ id: string }> }) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const { id } = await params;
  if (user.providerId && user.providerId !== id) notFound();
  const provider = await prisma.loanProvider.findUnique({
    where: { id },
    include: {
      products: {
        orderBy: { name: 'asc' },
        select: { id: true, name: true, code: true, status: true },
      },
      terms: { orderBy: { version: 'desc' }, take: 5 },
    },
  });
  if (!provider) notFound();
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  const funds = await fundPosition(prisma, id);
  const canUpdate = hasPermission(user, 'providers', 'update');
  const activeTerms = provider.terms.find((t) => t.isActive);
  const providerInitial = providerFormValues(provider);
  return { activeTerms, canUpdate, currency, funds, provider, providerInitial };
}
