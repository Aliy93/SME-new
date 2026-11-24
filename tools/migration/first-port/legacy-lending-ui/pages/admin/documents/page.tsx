import Link from 'next/link';
import { formatDateTime } from '@/features/lending/lib/format';
import { BORROWER_DOCUMENT_STATUSES } from '@/features/lending/lib/types';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import {
  EmptyRow,
  FilterBar,
  Pager,
  TableCard,
} from '@/features/lending/components/admin/data-shell';
import {
  documentStatusKey,
  StatusBadge,
  statusLabel,
} from '@/features/lending/components/admin/status-badge';
import {
  FilterSubmit,
  SelectFilter,
  TextFilter,
} from '@/features/lending/components/admin/filters';
import { cn } from '@/features/lending/lib/utils';
import { loadView, type LendingPageProps, type ViewOf } from '@/features/lending/api/views';

export const metadata = { title: 'Documents' };

/** The dot on each document chip, so a borrower's documents read at a glance when their statuses differ. */
const STATUS_DOT: Record<string, string> = {
  PENDING: 'bg-warning',
  APPROVED: 'bg-success',
  REJECTED: 'bg-danger',
};

/**
 * Borrower documents waiting for review, oldest first, one entry per borrower.
 *
 * Each reviewer's queue is what they may decide: bank staff get the bank's
 * documents, a provider's staff their own provider's. Bank staff can also look
 * at providers' documents, read-only.
 */
export default async function DocumentsPage(props: LendingPageProps) {
  const {
    approvedSiblings,
    borrowers,
    canDecide,
    owner,
    page,
    pageSize,
    params,
    status,
    total,
    user,
  } = await loadView('admin', 'documents', props);
  const isReplacement = (d: ViewOf<'admin', 'documents'>['documents'][number]) =>
    d.status === 'PENDING' &&
    approvedSiblings.some(
      (a) => a.borrowerId === d.borrowerId && a.documentTypeId === d.documentTypeId,
    );
  return (
    <>
      <PageHeader
        title="Documents"
        description={
          user.providerId
            ? "Documents your products ask for. Borrowers cannot apply until they are approved. The bank's own documents are reviewed by bank staff."
            : "The bank's documents, asked of every borrower. Borrowers cannot apply until they are approved. Providers' documents are reviewed by each provider's own staff."
        }
      />
      <FilterBar>
        <TextFilter name="q" label="Borrower" value={params.q} placeholder="Phone or name" />
        <SelectFilter
          name="status"
          label="Status"
          value={status}
          allLabel="Any status"
          options={BORROWER_DOCUMENT_STATUSES.map((s) => ({
            value: s,
            label: documentStatusLabel(s),
          }))}
        />
        {!user.providerId && (
          <SelectFilter
            name="owner"
            label="Documents"
            value={owner === 'all' ? '' : owner}
            allLabel="Bank and providers"
            options={[
              { value: 'bank', label: 'Bank documents' },
              { value: 'providers', label: 'Provider documents (view only)' },
            ]}
          />
        )}
        <FilterSubmit />
      </FilterBar>

      <TableCard>
        <table className="w-full min-w-[860px] text-sm">
          <thead className="border-b border-border bg-surface-muted/50 text-left">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Borrower</th>
              <th className="px-4 py-2.5 font-semibold">Documents</th>
              <th className="px-4 py-2.5 font-semibold">Submitted</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {borrowers.length === 0 && (
              <EmptyRow
                colSpan={5}
                message={
                  status === 'PENDING' ? 'Nothing is waiting for review.' : 'No documents match.'
                }
              />
            )}
            {borrowers.map((docs) => {
              const borrower = docs[0]!.borrower;
              const owners = [...new Set(docs.map((d) => d.documentType.provider?.name ?? 'Bank'))];
              const statuses = BORROWER_DOCUMENT_STATUSES.filter((s) =>
                docs.some((d) => d.status === s),
              );
              // Where "Review" starts: the document of theirs this reviewer has waited on longest.
              const next = docs.find(
                (d) =>
                  d.status === 'PENDING' &&
                  canDecide &&
                  (d.providerId ?? null) === (user.providerId ?? null),
              );
              return (
                <tr key={borrower.id} className="hover:bg-surface-muted/30">
                  <td className="whitespace-nowrap px-4 py-3">
                    <Link
                      href={`/admin/borrowers/${borrower.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {borrower.fullName ?? '—'}
                    </Link>
                    <p className="font-mono text-xs text-muted-foreground">
                      {borrower.phoneNumber}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {docs.map((d) => (
                        <Link
                          key={d.id}
                          href={`/admin/documents/${d.id}`}
                          title={`${documentStatusLabel(d.status)} · version ${d.version} · sent ${formatDateTime(d.submittedAt)}`}
                          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1 text-xs font-medium transition hover:border-primary hover:text-primary"
                        >
                          <span
                            className={cn(
                              'h-1.5 w-1.5 shrink-0 rounded-full',
                              STATUS_DOT[d.status] ?? 'bg-muted-foreground/50',
                            )}
                          />
                          {d.documentType.name}
                          {(d.version > 1 || isReplacement(d)) && (
                            <span className="font-normal text-muted-foreground">
                              v{d.version}
                              {isReplacement(d) && ' · replacement'}
                            </span>
                          )}
                        </Link>
                      ))}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{owners.join(', ')}</p>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs">
                    {formatDateTime(docs[0]!.submittedAt)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {statuses.map((s) => (
                        <StatusBadge
                          key={s}
                          status={documentStatusKey(s)}
                          className="whitespace-nowrap"
                        />
                      ))}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right">
                    <Link
                      href={`/admin/documents/${(next ?? docs[0])!.id}`}
                      className="text-sm font-medium text-primary hover:underline"
                    >
                      {next ? 'Review →' : 'View →'}
                    </Link>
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
          basePath="/admin/documents"
          params={{ status, owner: user.providerId ? undefined : owner, q: params.q }}
        />
      </TableCard>
    </>
  );
}

function documentStatusLabel(status: string) {
  return statusLabel(documentStatusKey(status));
}
