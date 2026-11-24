import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { centsToNumber, toCents } from '@/features/lending/lib/money';
import { formatDateTime } from '@/features/lending/lib/format';
import { brandStyle, honeycomb, brandTokens } from '@/features/lending/lib/brand';
import { StatusBadge } from '@/features/lending/components/admin/status-badge';
import { ProviderIcon } from '@/features/lending/components/provider-icon';
import { money } from '@/features/lending/components/money';
import { ApplicationActions } from './application-actions';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Application' };

export default async function BorrowerApplicationPage(props: LendingPageProps) {
  const { application, missing, missingText } = await loadView('app', 'applications/:id', props);
  const { foreground } = brandTokens(application.provider.colorHex, { lightText: true });
  return (
    <div className="space-y-4">
      <Link href="/loans" className="inline-flex items-center text-sm text-muted-foreground">
        <ChevronLeft className="h-4 w-4" /> My loans
      </Link>

      <section
        className="brand-surface relative overflow-hidden rounded-2xl p-4 shadow-lg"
        style={brandStyle(application.provider.colorHex, { lightText: true })}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={honeycomb(foreground, 0.22)}
          aria-hidden
        />
        <div className="relative">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[11px] opacity-85">
                <ProviderIcon icon={application.provider.icon} className="h-3.5 w-3.5" />
                <span className="truncate">
                  {application.provider.name} · {application.applicationNo}
                </span>
              </p>
              <h1 className="truncate text-lg font-bold">{application.product.name}</h1>
            </div>
            <span
              className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold"
              style={{ backgroundColor: 'var(--brand-chip)' }}
            >
              {application.status === 'SUBMITTED'
                ? 'Under review'
                : application.status.toLowerCase()}
            </span>
          </div>
          <p className="num mt-3 text-3xl font-bold tracking-tight">
            {money(centsToNumber(toCents(application.requestedAmount)))}
          </p>
          <p className="text-xs opacity-80">Submitted {formatDateTime(application.createdAt)}</p>
        </div>
      </section>

      {application.status === 'REJECTED' && application.reviewNote && (
        <p className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
          {application.reviewNote}
        </p>
      )}

      {application.status !== 'SUBMITTED' && (
        <p className="flex items-center justify-between rounded-xl border border-border bg-surface p-3 text-sm">
          <StatusBadge status={application.status} />
          {application.loanId && (
            <Link
              href={`/loans/${application.loanId}`}
              className="inline-flex items-center gap-0.5 font-medium text-primary"
            >
              View your loan <ChevronRight className="h-4 w-4" />
            </Link>
          )}
        </p>
      )}

      {missing.length > 0 && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
          Before this can be approved: {missingText}.{' '}
          <Link href="/me" className="font-medium text-primary underline">
            Go to My documents
          </Link>
        </p>
      )}

      <ApplicationActions
        applicationId={application.id}
        open={application.status === 'SUBMITTED'}
      />
    </div>
  );
}
