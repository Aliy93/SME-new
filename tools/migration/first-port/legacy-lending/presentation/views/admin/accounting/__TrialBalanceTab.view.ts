import { trialBalance } from '#modules/lending/application/accounting/ledger.js';

/** Data for admin/accounting/page.tsx › TrialBalanceTab (the server component's data loading). */
export async function load({
  providerId,
  asOf,
}: {
  providerId: string;
  asOf: number;
  currency: string;
}) {
  const rows = await trialBalance(providerId, asOf);
  const totals = rows.reduce(
    (t, r) => ({ debit: t.debit + r.debit, credit: t.credit + r.credit }),
    { debit: 0, credit: 0 },
  );
  return { rows, totals };
}
