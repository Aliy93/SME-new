import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { parseIsoDay, today } from '#modules/lending/domain/business-date.js';
import { generalLedger } from '#modules/lending/application/reports.js';

/** Data for admin/accounting/accounts/[id]/page.tsx (the server component's data loading). */
export async function load({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const { id } = await params;
  const query = await searchParams;
  const account = await prisma.ledgerAccount.findUnique({
    where: { id },
    select: { providerId: true },
  });
  if (!account || (user.providerId && account.providerId !== user.providerId)) notFound();
  const to = parseIsoDay(query.to, today());
  const from = parseIsoDay(query.from, to - 30);
  const ledger = await generalLedger(id, from, to);
  if (!ledger) notFound();
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  return { account, currency, from, id, ledger, to };
}
