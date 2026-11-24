import { isCbsSimulated } from '#modules/lending/infrastructure/dev-switches.js';
import { parseColumns } from '#modules/lending/domain/data-provisioning.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { providerFieldCatalogue } from '#modules/lending/application/field-catalogue.js';
import { oneFieldPerParameter } from '#modules/lending/domain/scoring-fields.js';

/** Data for admin/credit-scoring/page.tsx (the server component's data loading). */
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
  const [parameters, configs, pending] = await Promise.all([
    prisma.scoringParameter.findMany({
      where: { providerId },
      orderBy: { sortOrder: 'asc' },
      include: { rules: true },
    }),
    prisma.dataProvisioningConfig.findMany({
      where: { providerId },
      include: {
        uploads: { orderBy: { createdAt: 'desc' }, take: 3 },
        _count: { select: { rows: true } },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.pendingChange.count({
      where: { entityType: 'ScoringModel', entityId: providerId, status: 'PENDING' },
    }),
  ]);
  const catalogue = await providerFieldCatalogue(prisma, providerId);
  const model = oneFieldPerParameter(parameters);
  const bankSimulated = isCbsSimulated();
  const configColumns = Object.fromEntries(
    configs.map((config) => [config.id, parseColumns(config.columns)]),
  );
  return {
    bankSimulated,
    catalogue,
    configColumns,
    configs,
    model,
    pending,
    providerId,
    providers,
    user,
  };
}
