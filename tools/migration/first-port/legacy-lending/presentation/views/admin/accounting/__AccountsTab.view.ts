import { prisma } from '#modules/lending/infrastructure/db.js';
import { ACCOUNT_TYPE_LABELS } from '#modules/lending/domain/accounting/chart.js';
import type { AccountType } from '#modules/lending/domain/types.js';

/** Data for admin/accounting/page.tsx › AccountsTab (the server component's data loading). */
export async function load({ providerId }: { providerId: string; currency: string }) {
  const accounts = await prisma.ledgerAccount.findMany({
    where: { providerId },
    orderBy: { code: 'asc' },
  });
  const types = Object.keys(ACCOUNT_TYPE_LABELS) as AccountType[];
  return { accounts, types };
}
