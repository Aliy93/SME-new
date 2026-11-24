import { dayToIso } from '@/features/lending/lib/business-date';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import { EmptyRow, FilterBar, TableCard } from '@/features/lending/components/admin/data-shell';
import { FilterSubmit, TextFilter } from '@/features/lending/components/admin/filters';
import { Button } from '@/features/lending/components/ui/button';
import { moneyCents } from '@/features/lending/components/money';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'General ledger' };

export default async function AccountLedgerPage(props: LendingPageProps) {
  const { account, currency, from, id, ledger, to } = await loadView(
    'admin',
    'accounting/accounts/:id',
    props,
  );
  return (
    <>
      <PageHeader
        title={`${ledger.account.code} ${ledger.account.name}`}
        breadcrumbs={[
          { label: 'Accounting', href: `/admin/accounting?providerId=${account.providerId}` },
          { label: ledger.account.name },
        ]}
        description={`${ledger.account.provider} · ${ledger.account.type}`}
      />
      <FilterBar>
        <TextFilter name="from" label="From" type="date" value={dayToIso(from)} />
        <TextFilter name="to" label="To" type="date" value={dayToIso(to)} />
        <FilterSubmit />
        <Button asChild variant="outline" size="sm" className="h-9">
          <a
            href={`/api/admin/accounting/export?kind=general-ledger&accountId=${id}&from=${dayToIso(from)}&to=${dayToIso(to)}`}
          >
            Export CSV
          </a>
        </Button>
      </FilterBar>
      <TableCard>
        <table className="w-full min-w-[860px] text-sm">
          <thead className="border-b border-border bg-surface-muted/50 text-left">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Date</th>
              <th className="px-4 py-2.5 font-semibold">Journal</th>
              <th className="px-4 py-2.5 font-semibold">Description</th>
              <th className="px-4 py-2.5 text-right font-semibold">Debit</th>
              <th className="px-4 py-2.5 text-right font-semibold">Credit</th>
              <th className="px-4 py-2.5 text-right font-semibold">Balance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            <tr className="bg-surface-muted/30">
              <td className="px-4 py-2" colSpan={5}>
                Opening balance
              </td>
              <td className="num px-4 py-2 text-right">
                {moneyCents(ledger.openingBalance, currency)}
              </td>
            </tr>
            {ledger.rows.length === 0 && (
              <EmptyRow colSpan={6} message="No postings in this range." />
            )}
            {ledger.rows.map((r, i) => (
              <tr key={i}>
                <td className="px-4 py-2">{r.date}</td>
                <td className="px-4 py-2 font-mono text-xs">
                  {r.journalNo}
                  <span className="ml-1 rounded bg-surface-muted px-1 text-[10px]">{r.type}</span>
                </td>
                <td className="px-4 py-2">{r.description}</td>
                <td className="num px-4 py-2 text-right">{r.debit ? moneyCents(r.debit) : ''}</td>
                <td className="num px-4 py-2 text-right">{r.credit ? moneyCents(r.credit) : ''}</td>
                <td className="num px-4 py-2 text-right">{moneyCents(r.balance)}</td>
              </tr>
            ))}
            <tr className="bg-surface-muted/40 font-semibold">
              <td className="px-4 py-2" colSpan={5}>
                Closing balance
              </td>
              <td className="num px-4 py-2 text-right">
                {moneyCents(ledger.closingBalance, currency)}
              </td>
            </tr>
          </tbody>
        </table>
      </TableCard>
    </>
  );
}
