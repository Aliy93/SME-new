import Link from 'next/link';
import { dayToIso } from '@/features/lending/lib/business-date';
import { toCents } from '@/features/lending/lib/money';
import { REPAYMENT_CHANNELS } from '@/features/lending/lib/types';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import {
  EmptyRow,
  FilterBar,
  Pager,
  TableCard,
} from '@/features/lending/components/admin/data-shell';
import { StatusBadge } from '@/features/lending/components/admin/status-badge';
import {
  FilterSubmit,
  SelectFilter,
  TextFilter,
} from '@/features/lending/components/admin/filters';
import { moneyCents } from '@/features/lending/components/money';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Repayments' };

/** One line of the list: a repayment that was posted, or a payment that failed before it could be. */

export default async function RepaymentsPage(props: LendingPageProps) {
  const {
    currency,
    failedCount,
    from,
    page,
    pageSize,
    params,
    repaymentCount,
    rows,
    sums,
    to,
    user,
  } = await loadView('admin', 'repayments', props);
  return (
    <>
      <PageHeader
        title="Repayments"
        description={`Successful repayments total ${moneyCents(toCents(sums._sum.amount), currency)} for ${dayToIso(from)} to ${dayToIso(to)}. Reversals are requested from the loan page.`}
      />
      <FilterBar>
        <TextFilter name="from" label="From" type="date" value={dayToIso(from)} />
        <TextFilter name="to" label="To" type="date" value={dayToIso(to)} />
        <SelectFilter
          name="channel"
          label="Channel"
          value={params.channel}
          options={REPAYMENT_CHANNELS.map((c) => ({ value: c, label: c }))}
        />
        <SelectFilter
          name="status"
          label="Status"
          value={params.status}
          options={[
            { value: 'POSTED', label: 'Success' },
            { value: 'FAILED', label: 'Failed' },
            { value: 'REVERSED', label: 'Reversed' },
          ]}
        />
        <FilterSubmit />
      </FilterBar>
      <TableCard>
        <table className="w-full min-w-[1500px] text-sm">
          <thead className="border-b border-border bg-surface-muted/50 text-left">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Receipt</th>
              <th className="px-4 py-2.5 font-semibold">Value date</th>
              <th className="px-4 py-2.5 font-semibold">Loan</th>
              <th className="px-4 py-2.5 font-semibold">Borrower</th>
              <th className="px-4 py-2.5 font-semibold">Channel</th>
              <th className="px-4 py-2.5 font-semibold">Credit account</th>
              <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
              <th className="px-4 py-2.5 text-right font-semibold">Principal</th>
              <th className="px-4 py-2.5 text-right font-semibold">Interest</th>
              <th className="px-4 py-2.5 text-right font-semibold">Fee</th>
              <th className="px-4 py-2.5 text-right font-semibold">Penalty</th>
              <th className="px-4 py-2.5 text-right font-semibold">Tax</th>
              <th className="px-4 py-2.5 text-right font-semibold">Overpaid</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.length === 0 && <EmptyRow colSpan={14} message="No repayments in this range." />}
            {rows.map((r) => (
              <tr key={r.id} className="hover:bg-surface-muted/30">
                <td className="px-4 py-2.5">
                  <span className="font-mono">{r.reference ?? r.receiptNo ?? '—'}</span>
                  {r.reference && r.receiptNo && (
                    <p className="text-xs text-muted-foreground">{r.receiptNo}</p>
                  )}
                </td>
                <td className="px-4 py-2.5">{dayToIso(r.valueDay)}</td>
                <td className="px-4 py-2.5">
                  <Link
                    href={`/admin/loans/${r.loan.id}`}
                    className="font-mono text-primary hover:underline"
                  >
                    {r.loan.loanNumber}
                  </Link>
                  {!user.providerId && (
                    <p className="text-xs text-muted-foreground">{r.loan.provider.name}</p>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  {r.loan.borrower.fullName ?? '—'}
                  <p className="font-mono text-xs text-muted-foreground">
                    {r.loan.borrower.phoneNumber}
                  </p>
                </td>
                <td className="px-4 py-2.5">{r.channel}</td>
                <td className="px-4 py-2.5 font-mono">{r.creditAccount ?? '—'}</td>
                <td className="num px-4 py-2.5 text-right font-medium">{moneyCents(r.amount)}</td>
                {(['principal', 'interest', 'fee', 'penalty', 'tax', 'excess'] as const).map(
                  (part) => (
                    <td key={part} className="num px-4 py-2.5 text-right">
                      {r.portions ? moneyCents(r.portions[part]) : '—'}
                    </td>
                  ),
                )}
                <td className="px-4 py-2.5">
                  <StatusBadge status={r.status} />
                  {r.note && (
                    <p
                      className="max-w-[200px] truncate text-xs text-muted-foreground"
                      title={r.note}
                    >
                      {r.note}
                    </p>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager
          page={page}
          pageSize={pageSize}
          total={repaymentCount + failedCount}
          basePath="/admin/repayments"
          params={{
            from: dayToIso(from),
            to: dayToIso(to),
            channel: params.channel,
            status: params.status,
          }}
        />
      </TableCard>
    </>
  );
}
