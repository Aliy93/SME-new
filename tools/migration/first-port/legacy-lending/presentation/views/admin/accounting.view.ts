import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { fundPosition } from '#modules/lending/application/loan-service.js';

const TABS = [
  { key: 'accounts', label: 'Chart of accounts' },
  { key: 'journals', label: 'Journals' },
  { key: 'trial-balance', label: 'Trial balance' },
  { key: 'verification', label: 'Verification' },
];
type Search = {
  providerId?: string;
  tab?: string;
  asOf?: string;
  type?: string;
  from?: string;
  to?: string;
  page?: string;
};

/** Data for admin/accounting/page.tsx (the server component's data loading). */
export async function load({ searchParams }: { searchParams: Promise<Search> }) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const tab = TABS.some((t) => t.key === params.tab) ? params.tab! : 'accounts';
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  const providers = await prisma.loanProvider.findMany({
    where: user.providerId ? { id: user.providerId } : {},
    select: { id: true, name: true, code: true },
    orderBy: { name: 'asc' },
  });
  const provider =
    providers.find((p) => p.id === (user.providerId ?? params.providerId)) ?? providers[0];
  if (!provider) {
    return { __early: 0 as const };
  }
  const funds = await fundPosition(prisma, provider.id);
  const payable = await prisma.ledgerAccount.findUnique({
    where: { providerId_systemKey: { providerId: provider.id, systemKey: 'TAX_PAYABLE' } },
    select: { balance: true },
  });
  const canRequest = hasPermission(user, 'accounting', 'create');
  return { canRequest, currency, funds, params, payable, provider, providers, tab, user };
}
