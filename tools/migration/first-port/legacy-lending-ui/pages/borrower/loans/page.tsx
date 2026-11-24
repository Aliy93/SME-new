import Link from 'next/link';
import { ChevronRight, Inbox } from 'lucide-react';
import { centsToNumber, toCents } from '@/features/lending/lib/money';
import { alpha, brandStyle, honeycomb, PLATFORM_BRAND } from '@/features/lending/lib/brand';
import { StatusBadge } from '@/features/lending/components/admin/status-badge';
import { ProviderIcon } from '@/features/lending/components/provider-icon';
import { money } from '@/features/lending/components/money';
import { LoanCard } from '@/features/lending/components/borrower/loan-card';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'My loans' };

/**
 * Every loan the borrower has had, newest first, split by what they can still
 * do about it: the ones they are carrying come with a Repay button, the ones
 * that are finished are a one-line record. A closed loan is kept visible
 * because it is the borrower's own proof of having repaid.
 */
export default async function MyLoansPage(props: LendingPageProps) {
  const { applications, borrowed, closed, currency, loans, open, owed } = await loadView(
    'app',
    'loans',
    props,
  );
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-bold">My loans</h1>

      {/* The platform's gold with white text, matching the profile and home cards. */}
      <section
        className="brand-surface relative overflow-hidden rounded-2xl p-4 text-center shadow-lg"
        style={brandStyle(PLATFORM_BRAND, { lightText: true })}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-60"
          style={honeycomb('#FFFFFF', 0.22)}
          aria-hidden
        />
        <div className="relative grid grid-cols-3 gap-2">
          <div>
            <p className="text-[11px] opacity-85">Owed today</p>
            <p className="num mt-0.5 font-bold">{money(owed)}</p>
          </div>
          <div className="border-x" style={{ borderColor: 'var(--brand-line)' }}>
            <p className="text-[11px] opacity-85">Borrowed in all</p>
            <p className="num mt-0.5 font-bold">{money(borrowed)}</p>
          </div>
          <div>
            <p className="text-[11px] opacity-85">Loans</p>
            <p className="num mt-0.5 font-bold">{loans.length}</p>
          </div>
        </div>
      </section>
      {/* The currency once, under the figures, so three of them fit a phone. */}
      <p className="-mt-3 text-center text-[11px] text-muted-foreground">
        All amounts in {currency}.
      </p>

      {loans.length === 0 && applications.length === 0 && (
        <p className="rounded-2xl border border-border bg-surface p-8 text-center text-sm text-muted-foreground">
          <Inbox className="mx-auto mb-2 h-8 w-8 opacity-40" />
          You have no loans yet.{' '}
          <Link href="/home" className="font-medium text-primary underline">
            See what you can borrow
          </Link>
        </p>
      )}

      {open.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-muted-foreground">Carrying now</h2>
          {open.map(({ view, provider }) => (
            <LoanCard key={view.id} loan={view} colorHex={provider.colorHex} />
          ))}
        </section>
      )}

      {applications.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-muted-foreground">Applications</h2>
          <ul className="space-y-2">
            {applications.map((application) => (
              <li key={application.id}>
                <Link
                  href={`/applications/${application.id}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3 text-sm"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
                      style={{
                        backgroundColor: alpha(application.provider.colorHex, 0.12),
                        borderColor: alpha(application.provider.colorHex, 0.3),
                      }}
                    >
                      <ProviderIcon
                        icon={application.provider.icon}
                        color={application.provider.colorHex}
                        className="h-4 w-4"
                      />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{application.product.name}</span>
                      <span className="num block text-xs text-muted-foreground">
                        {money(centsToNumber(toCents(application.requestedAmount)), currency)} ·{' '}
                        {application.applicationNo}
                      </span>
                    </span>
                  </span>
                  <StatusBadge status={application.status} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {closed.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-muted-foreground">Finished</h2>
          <ul className="space-y-2">
            {closed.map(({ view, provider }) => (
              <li key={view.id}>
                <Link
                  href={`/loans/${view.id}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3 text-sm"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
                      style={{
                        backgroundColor: alpha(provider.colorHex, 0.12),
                        borderColor: alpha(provider.colorHex, 0.3),
                      }}
                    >
                      <ProviderIcon
                        icon={provider.icon}
                        color={provider.colorHex}
                        className="h-4 w-4"
                      />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{view.productName}</span>
                      <span className="num block text-xs text-muted-foreground">
                        {money(view.principal, view.currency)} · {view.loanNumber}
                      </span>
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <StatusBadge status={view.status} />
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
