import Link from 'next/link';
import { toCents } from '@/features/lending/lib/money';
import { formatDateTime } from '@/features/lending/lib/format';
import { APPLICATION_STATUSES } from '@/features/lending/lib/types';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import {
  EmptyRow,
  FilterBar,
  Pager,
  TableCard,
} from '@/features/lending/components/admin/data-shell';
import { StatusBadge, statusLabel } from '@/features/lending/components/admin/status-badge';
import {
  FilterSubmit,
  SelectFilter,
  TextFilter,
} from '@/features/lending/components/admin/filters';
import { moneyCents } from '@/features/lending/components/money';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Applications' };

export default async function ApplicationsPage(props: LendingPageProps) {
  const { applications, currency, page, pageSize, params, status, total, user } = await loadView(
    'admin',
    'applications',
    props,
  );
  return (
    <>
      <PageHeader
        title="Applications"
        description="Products marked for review wait here. Instant products are decided by the scoring model and disbursed straight away; they appear under their final status."
      />
      <FilterBar>
        <TextFilter
          name="q"
          label="Search"
          value={params.q}
          placeholder="Application no., phone or name"
        />
        <SelectFilter
          name="status"
          label="Status"
          value={status}
          allLabel="Any status"
          options={APPLICATION_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
        />
        <FilterSubmit />
      </FilterBar>
      <TableCard>
        <table className="w-full min-w-[900px] text-sm">
          <thead className="border-b border-border bg-surface-muted/50 text-left">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Application</th>
              <th className="px-4 py-2.5 font-semibold">Borrower</th>
              <th className="px-4 py-2.5 font-semibold">Product</th>
              <th className="px-4 py-2.5 text-right font-semibold">Requested</th>
              <th className="px-4 py-2.5 text-right font-semibold">Score</th>
              <th className="px-4 py-2.5 font-semibold">Decision</th>
              <th className="px-4 py-2.5 font-semibold">Submitted</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {applications.length === 0 && <EmptyRow colSpan={8} message="No applications match." />}
            {applications.map((a) => {
              return (
                <tr key={a.id} className="hover:bg-surface-muted/30">
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/admin/applications/${a.id}`}
                      className="font-mono font-medium text-primary hover:underline"
                    >
                      {a.applicationNo}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5">
                    <p className="font-medium">
                      {a.borrower.fullName ?? '—'}{' '}
                      {a.borrower.isNpl && <StatusBadge status="NPL" className="ml-1" />}
                    </p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {a.borrower.phoneNumber}
                    </p>
                  </td>
                  <td className="px-4 py-2.5">
                    {a.product.name}
                    {!user.providerId && (
                      <p className="text-xs text-muted-foreground">{a.provider.name}</p>
                    )}
                  </td>
                  <td className="num px-4 py-2.5 text-right">
                    {moneyCents(toCents(a.requestedAmount), currency)}
                  </td>
                  <td className="num px-4 py-2.5 text-right">{a.score ?? '—'}</td>
                  <td className="px-4 py-2.5 text-xs">
                    {a.product.requiresReview ? 'Officer review' : 'Instant'}
                  </td>
                  <td className="px-4 py-2.5 text-xs">{formatDateTime(a.createdAt)}</td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={a.status} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Pager
          page={page}
          pageSize={pageSize}
          total={total}
          basePath="/admin/applications"
          params={{ status, q: params.q }}
        />
      </TableCard>
    </>
  );
}
