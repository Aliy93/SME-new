import Link from 'next/link';
import { toCents } from '@/features/lending/lib/money';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import { EmptyRow, TableCard } from '@/features/lending/components/admin/data-shell';
import { StatusBadge } from '@/features/lending/components/admin/status-badge';
import { ProviderForm } from '@/features/lending/components/admin/provider-form';
import { ProviderBadge } from '@/features/lending/components/provider-icon';
import { moneyCents } from '@/features/lending/components/money';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Providers' };

export default async function ProvidersPage(props: LendingPageProps) {
  const { canCreate, currency, providers } = await loadView('admin', 'providers', props);
  return (
    <>
      <PageHeader
        title="Providers"
        description="Lenders on the platform. Each has its own book of accounts, products and scoring model."
      />
      <TableCard>
        <table className="w-full min-w-[820px] text-sm">
          <thead className="border-b border-border bg-surface-muted/50 text-left">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Provider</th>
              <th className="px-4 py-2.5 font-semibold">Code</th>
              <th className="px-4 py-2.5 text-right font-semibold">Products</th>
              <th className="px-4 py-2.5 text-right font-semibold">Fund cash</th>
              <th className="px-4 py-2.5 text-right font-semibold">Reserved</th>
              <th className="px-4 py-2.5 text-right font-semibold">Loans receivable</th>
              <th className="px-4 py-2.5 font-semibold">NPL after</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {providers.length === 0 && <EmptyRow colSpan={8} message="No providers yet." />}
            {providers.map((p) => {
              const balance = (key: string) =>
                toCents(p.accounts.find((a) => a.systemKey === key)?.balance);
              return (
                <tr key={p.id} className="hover:bg-surface-muted/30">
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/admin/providers/${p.id}`}
                      className="flex items-center gap-2 font-medium text-primary hover:underline"
                    >
                      <ProviderBadge icon={p.icon} color={p.colorHex} />
                      {p.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 font-mono">{p.code}</td>
                  <td className="num px-4 py-2.5 text-right">{p._count.products}</td>
                  <td className="num px-4 py-2.5 text-right">
                    {moneyCents(balance('CASH'), currency)}
                  </td>
                  <td className="num px-4 py-2.5 text-right">
                    {moneyCents(toCents(p.reservedFunds), currency)}
                  </td>
                  <td className="num px-4 py-2.5 text-right">
                    {moneyCents(balance('LOANS_RECEIVABLE'), currency)}
                  </td>
                  <td className="px-4 py-2.5">{p.nplThresholdDays} days</td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={p.status} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableCard>

      {canCreate && (
        <section className="panel mt-6 p-4">
          <h2 className="font-semibold">New provider</h2>
          <p className="mb-4 text-sm text-muted-foreground">
            Created once a second person approves it, with its chart of accounts. Fund it from
            Accounting → Capital.
          </p>
          <ProviderForm canSubmit />
        </section>
      )}
    </>
  );
}
