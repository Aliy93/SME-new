import Link from 'next/link';
import { toCents } from '@/features/lending/lib/money';
import { dayFromDate, formatDay } from '@/features/lending/lib/business-date';
import { formatDateTime } from '@/features/lending/lib/format';
import { DISBURSEMENT_STATUSES } from '@/features/lending/lib/types';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import { EmptyRow, Pager, TableCard } from '@/features/lending/components/admin/data-shell';
import { StatusBadge, statusLabel } from '@/features/lending/components/admin/status-badge';
import { ActionDialog, ConfirmButton } from '@/features/lending/components/admin/action-dialog';
import { moneyCents } from '@/features/lending/components/money';
import { cn } from '@/features/lending/lib/utils';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Disbursements' };

export default async function DisbursementsPage(props: LendingPageProps) {
  const { attempts, canUpdate, counts, currency, page, pageSize, settings, status, total, user } =
    await loadView('admin', 'disbursements', props);
  const countOf = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  return (
    <>
      <PageHeader
        title="Disbursements"
        description="Every attempt to pay a loan out through core banking. A loan goes on the books only when core banking confirms; an attempt whose outcome is unknown must be checked in core banking and resolved here."
        actions={
          canUpdate && !user.providerId ? (
            <ConfirmButton
              label="Process queue now"
              confirm="Send every queued disbursement to core banking now?"
              endpoint="/api/admin/disbursements"
              body={{ action: 'process-queue' }}
            />
          ) : null
        }
      />

      {!settings['lending.disbursementsEnabled'] && (
        <div className="mb-4 rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm font-medium text-danger">
          Disbursements are switched off in Settings. Approved loans are queued and nothing is sent
          to core banking.
        </div>
      )}

      <nav className="mb-4 flex flex-wrap gap-2">
        {[undefined, ...DISBURSEMENT_STATUSES].map((s) => (
          <Link
            key={s ?? 'all'}
            href={s ? `/admin/disbursements?status=${s}` : '/admin/disbursements'}
            className={cn(
              'rounded-full border px-3 py-1 text-sm font-medium',
              s === status
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-surface hover:bg-surface-muted',
            )}
          >
            {s ? `${statusLabel(s)} (${countOf(s)})` : 'All'}
          </Link>
        ))}
      </nav>

      <TableCard>
        <table className="w-full min-w-[1250px] text-sm">
          <thead className="border-b border-border bg-surface-muted/50 text-left">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Requested</th>
              <th className="px-4 py-2.5 font-semibold">Loan</th>
              <th className="px-4 py-2.5 font-semibold">Borrower</th>
              <th className="px-4 py-2.5 font-semibold">Debit account</th>
              <th className="px-4 py-2.5 font-semibold">Credit account</th>
              <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
              <th className="px-4 py-2.5 font-semibold">Maturity</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
              <th className="px-4 py-2.5 font-semibold">CBS reference / detail</th>
              <th className="px-4 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {attempts.length === 0 && <EmptyRow colSpan={10} message="Nothing here." />}
            {attempts.map((a) => (
              <tr key={a.id} className="align-top hover:bg-surface-muted/30">
                <td className="px-4 py-2.5 text-xs">{formatDateTime(a.createdAt)}</td>
                <td className="px-4 py-2.5">
                  <Link
                    href={`/admin/loans/${a.loan.id}`}
                    className="font-mono text-primary hover:underline"
                  >
                    {a.loan.loanNumber}
                  </Link>
                  {!user.providerId && (
                    <p className="text-xs text-muted-foreground">{a.loan.provider.name}</p>
                  )}
                </td>
                <td className="px-4 py-2.5">
                  {a.loan.borrower.fullName ?? '—'}
                  <p className="font-mono text-xs text-muted-foreground">
                    {a.loan.borrower.phoneNumber}
                  </p>
                </td>
                {/* The provider's funding account as it is set now; core banking picks the account from the provider code. */}
                <td className="px-4 py-2.5 font-mono">{a.loan.provider.fundingAccountNo ?? '—'}</td>
                <td className="px-4 py-2.5 font-mono">{a.creditAccount}</td>
                <td className="num px-4 py-2.5 text-right">
                  {moneyCents(toCents(a.amount), currency)}
                </td>
                <td className="whitespace-nowrap px-4 py-2.5">
                  {a.loan.maturityDate ? formatDay(dayFromDate(a.loan.maturityDate)) : '—'}
                </td>
                <td className="px-4 py-2.5">
                  <StatusBadge status={a.status} />
                </td>
                <td className="max-w-[280px] px-4 py-2.5 text-xs">
                  {a.cbsReference && <p className="font-mono">{a.cbsReference}</p>}
                  <p className="text-muted-foreground">
                    {a.errorMessage ??
                      a.resolutionNote ??
                      (a.httpStatus ? `HTTP ${a.httpStatus}` : '')}
                  </p>
                </td>
                <td className="px-4 py-2.5 text-right">
                  {canUpdate && a.status === 'UNKNOWN' && (
                    <ActionDialog
                      label="Resolve"
                      title={`Resolve ${a.loan.loanNumber}`}
                      description="Check the transfer in core banking first. Confirm books the loan from today; failed releases the funds and nothing is owed. Needs approval."
                      endpoint="/api/admin/disbursements"
                      extra={{ action: 'resolve', attemptId: a.id }}
                      submitLabel="Send for approval"
                      fields={[
                        {
                          name: 'resolution',
                          label: 'What core banking shows',
                          type: 'select',
                          required: true,
                          options: [
                            { value: 'CONFIRM', label: 'The money reached the borrower' },
                            { value: 'FAIL', label: 'No money was sent' },
                          ],
                        },
                        {
                          name: 'reference',
                          label: 'Core banking reference',
                          help: 'Required when confirming.',
                          defaultValue: a.cbsReference ?? '',
                        },
                        {
                          name: 'note',
                          label: 'How you checked',
                          type: 'textarea',
                          required: true,
                        },
                      ]}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager
          page={page}
          pageSize={pageSize}
          total={total}
          basePath="/admin/disbursements"
          params={{ status }}
        />
      </TableCard>
    </>
  );
}
