import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { formatDateTime, timeAgo } from '@/features/lending/lib/format';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import { StatusBadge } from '@/features/lending/components/admin/status-badge';
import { EmptyRow, Pager, TableCard } from '@/features/lending/components/admin/data-shell';
import { Button } from '@/features/lending/components/ui/button';
import { cn } from '@/features/lending/lib/utils';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Approvals' };

const TABS = [
  { key: 'PENDING', label: 'Waiting' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'CANCELLED', label: 'Withdrawn' },
];

export default async function ApprovalsPage(props: LendingPageProps) {
  const { counts, decidableKinds, page, pageSize, pending, rows, status, total, user } =
    await loadView('admin', 'approvals', props);
  const countOf = (key: string) => counts.find((c) => c.status === key)?._count ?? 0;
  return (
    <>
      <PageHeader
        title="Approvals"
        description="Maker–checker queue. Nothing takes effect until someone other than the requester reviews and approves it; approving applies the change at once, in one transaction."
      />

      <nav className="mb-4 flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <Link
            key={tab.key}
            href={`/admin/approvals?status=${tab.key}`}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium',
              tab.key === status
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-surface hover:bg-surface-muted',
            )}
          >
            {tab.label}
            <span
              className={cn(
                'rounded-full px-1.5 text-xs',
                tab.key === status ? 'bg-primary-foreground/20' : 'bg-surface-muted',
              )}
            >
              {countOf(tab.key)}
            </span>
          </Link>
        ))}
      </nav>

      <TableCard>
        <table className="w-full min-w-[860px] text-sm">
          <thead className="border-b border-border bg-surface-muted/50 text-left">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Request</th>
              <th className="px-4 py-2.5 font-semibold">Provider</th>
              <th className="px-4 py-2.5 font-semibold">Requested by</th>
              <th className="px-4 py-2.5 font-semibold">{pending ? 'Waiting since' : 'Decided'}</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.length === 0 && (
              <EmptyRow
                colSpan={6}
                message={pending ? 'Nothing is waiting for approval.' : 'No requests here.'}
              />
            )}
            {rows.map(({ change, summary }) => {
              const own = change.createdById === user.id;
              const actionable = pending && !own && decidableKinds.includes(summary.kind);
              return (
                <tr key={change.id} className="hover:bg-surface-muted/30">
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/admin/approvals/${change.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {summary.label}
                    </Link>
                    {summary.subject && (
                      <p className="text-xs text-muted-foreground">
                        {summary.subject.label} · {summary.subject.name}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    {summary.provider ?? (
                      <span className="text-muted-foreground">Platform-wide</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    {summary.requestedBy}
                    {own && (
                      <span className="ml-1.5 rounded bg-surface-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        You
                      </span>
                    )}
                  </td>
                  <td
                    className="px-4 py-2.5"
                    title={formatDateTime(pending ? summary.requestedAt : summary.decidedAt)}
                  >
                    {pending ? (
                      timeAgo(summary.requestedAt)
                    ) : (
                      <>
                        {summary.decidedAt ? timeAgo(summary.decidedAt) : '—'}
                        {summary.decidedBy && (
                          <span className="block text-xs text-muted-foreground">
                            by {summary.decidedBy}
                          </span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={change.status} />
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Button asChild size="sm" variant={actionable ? 'default' : 'outline'}>
                      <Link href={`/admin/approvals/${change.id}`}>
                        {actionable ? 'Review' : 'View'}
                        <ChevronRight className="ml-1 h-3.5 w-3.5" />
                      </Link>
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableCard>
      <div className="panel mt-3">
        <Pager
          page={page}
          pageSize={pageSize}
          total={total}
          basePath="/admin/approvals"
          params={{ status }}
        />
      </div>
    </>
  );
}
