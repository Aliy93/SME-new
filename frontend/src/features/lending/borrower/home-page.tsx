'use client';

import { AlertTriangle, ChevronRight, Clock, HelpCircle, RefreshCw, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ApiSchemas } from '@/shared/api';
import { cn } from '@/shared/lib/cn';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Alert, Skeleton } from '@/shared/ui/feedback';
import { ProviderIcon } from '../components/shared/provider-icon';
import { QueryError } from '../components/shared/query-error';
import { useMoney } from '../hooks/use-money';
import {
  daysBetween,
  lastFour,
  textOn,
  useBorrowerDate,
  usePriceText,
  useReason,
} from './borrower-format';
import { LoanCard } from './loan-card';
import { useBranding, useHome, useMe, useProviderCredit } from './use-borrower-app';

type HomeLoan = ApiSchemas['LendingBorrowerHome']['loans'][number];
type Provider = ApiSchemas['LendingBorrowerHome']['providers'][number];

/** The loan that needs the borrower first: the most overdue, else the nearest due date. */
export function mostUrgentLoan(loans: readonly HomeLoan[]): HomeLoan | null {
  const active = loans.filter((l) => l.status === 'ACTIVE');
  const overdue = [...active]
    .filter((l) => l.daysPastDue > 0)
    .sort((a, b) => b.daysPastDue - a.daysPastDue)[0];
  if (overdue) return overdue;
  return (
    [...active]
      .filter((l) => l.nextInstallment)
      .sort((a, b) => a.nextInstallment!.dueDate.localeCompare(b.nextInstallment!.dueDate))[0] ??
    null
  );
}

/**
 * The borrower's home: what to pay next (whichever lender it is with), then
 * their lenders, the credit each offers them, loans and applications with the
 * lender chosen, and its products to apply for.
 */
export function BorrowerHomePage() {
  const t = useTranslations('lending.app.home');
  const money = useMoney();
  const params = useSearchParams();
  const home = useHome();
  const me = useMe();
  const branding = useBranding();
  const [chosen, setChosen] = useState(params.get('lender') ?? '');

  if (home.isPending) return <HomeSkeleton />;
  if (home.error || !home.data)
    return <QueryError error={home.error} onRetry={() => home.refetch()} />;
  const { providers, loans, pending, accounts } = home.data;
  const selected = providers.find((p) => p.id === chosen) ?? providers[0];
  const urgent = mostUrgentLoan(loans);
  if (!selected && !urgent) return <Alert tone="info">{t('noLenders')}</Alert>;

  const owed = loans.reduce((sum, l) => sum + l.outstanding.total, 0);
  const select = (id: string) => {
    setChosen(id);
    const next = new URLSearchParams(window.location.search);
    next.set('lender', id);
    window.history.replaceState(null, '', `?${next.toString()}`);
  };
  const mostOverdue = loans.find((l) => l.daysPastDue > 0) ? urgent : null;

  return (
    <div className="space-y-4">
      {me.data?.isNpl ? (
        <Alert
          tone="danger"
          action={
            mostOverdue ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`/loans/${mostOverdue.id}`}>{t('viewLoan')}</Link>
              </Button>
            ) : undefined
          }
        >
          <span className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('npl')}
          </span>
        </Alert>
      ) : null}

      {urgent ? <NextPayment loan={urgent} /> : null}

      {pending.map((a) => (
        <Link
          key={a.id}
          href={`/applications/${a.id}`}
          className="flex items-center justify-between gap-2 rounded-surface border border-warning/40 bg-warning-soft/40 p-3 text-sm"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Clock className="size-4 shrink-0 text-warning" aria-hidden />
            <span className="min-w-0">
              <span className="block truncate font-medium">{a.productName}</span>
              <span className="block text-xs text-muted-foreground">
                {t('underReview', { amount: money(a.amount) })}
              </span>
            </span>
          </span>
          <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
        </Link>
      ))}

      {selected ? (
        <>
          {providers.length > 1 ? (
            <div
              role="group"
              aria-label={t('lenders')}
              className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
            >
              {providers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={p.id === selected.id}
                  onClick={() => select(p.id)}
                  className={cn(
                    'flex shrink-0 items-center gap-2 rounded-pill border px-3 py-1.5 text-sm',
                    p.id === selected.id
                      ? 'border-primary bg-primary-soft font-semibold'
                      : 'border-border bg-surface',
                  )}
                >
                  <ProviderIcon icon={p.icon} color={p.colorHex} className="size-4" />
                  {p.name}
                  {p.openLoans ? (
                    <span className="text-xs text-muted-foreground tabular">({p.openLoans})</span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}

          <CreditCard
            provider={selected}
            holder={me.data?.fullName ?? null}
            account={accounts[0]?.accountNumber ?? null}
          />

          {owed > 0 && loans.length > 1 ? (
            <p className="rounded-control bg-surface-muted px-3 py-2 text-center text-xs text-muted-foreground">
              {t('owedEverywhere', { amount: money(owed) })}
            </p>
          ) : null}

          {loans.some((l) => l.providerId === selected.id) ? (
            <section className="space-y-3">
              <h2 className="text-base font-bold">{t('yourLoans', { lender: selected.name })}</h2>
              {loans
                .filter((l) => l.providerId === selected.id)
                .map((loan) => (
                  <LoanCard key={loan.id} loan={loan} />
                ))}
            </section>
          ) : null}

          <Offers providerId={selected.id} providerName={selected.name} />
        </>
      ) : null}

      <footer className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 pt-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Wallet className="size-3.5" aria-hidden />
          {t('repayEarly')}
        </span>
        {branding.data?.supportPhone ? (
          <a
            href={`tel:${branding.data.supportPhone}`}
            className="flex items-center gap-1.5 underline"
          >
            <HelpCircle className="size-3.5" aria-hidden />
            {branding.data.supportPhone}
          </a>
        ) : null}
      </footer>
    </div>
  );
}

/**
 * What to pay next, across every lender: the amount that keeps the loan on
 * track (charges included), the lower figure for paying today, and a way to pay.
 */
function NextPayment({ loan }: Readonly<{ loan: HomeLoan }>) {
  const t = useTranslations('lending.app.home');
  const money = useMoney();
  const date = useBorrowerDate();
  const next = loan.nextInstallment;
  const overdue = loan.daysPastDue > 0;
  const amount = overdue ? loan.amountDueNow : (next?.amount ?? 0);
  const days = next ? daysBetween(loan.asOf, next.dueDate) : 0;
  const charges =
    loan.outstanding.interest +
    loan.outstanding.fee +
    loan.outstanding.penalty +
    loan.outstanding.tax;
  const today = next ? Math.max(0, next.principal + charges - loan.credit) : amount;
  if (amount <= 0) return null;
  return (
    <section
      aria-labelledby="next-payment"
      className="space-y-1 rounded-surface border border-border bg-surface p-4"
    >
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <h2 id="next-payment" className="font-medium">
          {t('nextPayment', { lender: loan.providerName })}
        </h2>
        {overdue ? (
          <Badge tone="danger" dot>
            {t('overdueBy', { days: loan.daysPastDue })}
          </Badge>
        ) : (
          <Badge tone={days <= 3 ? 'warning' : 'neutral'} dot>
            {t('dueIn', { days })}
          </Badge>
        )}
      </div>
      <p className="text-2xl font-bold tabular">{money(amount, loan.currency)}</p>
      {!overdue && next ? (
        <p className="text-xs">
          {t('payBy', { date: date(next.dueDate), product: loan.productName })}
        </p>
      ) : (
        <p className="text-xs">{loan.productName}</p>
      )}
      {!overdue && today < amount ? (
        <p className="text-xs text-success">{t('payToday', { amount: money(today) })}</p>
      ) : null}
      <Button asChild className="mt-2 w-full">
        <Link href={`/loans/${loan.id}`}>
          <Wallet aria-hidden />
          {t('payNow')}
        </Link>
      </Button>
    </section>
  );
}

function CreditCard({
  provider,
  holder,
  account,
}: Readonly<{
  provider: Provider;
  holder: string | null;
  account: string | null;
}>) {
  const t = useTranslations('lending.app.home');
  const money = useMoney();
  const credit = useProviderCredit(provider.id);
  // Text picked for contrast with the lender's colour: dark on light colours.
  const ink = textOn(provider.colorHex);
  const figure = credit.data
    ? money(credit.data.available, credit.data.currency)
    : credit.isPending
      ? '…'
      : '—';
  return (
    <div
      className="rounded-surface p-5 shadow-card"
      style={{ background: provider.colorHex, color: ink }}
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 font-semibold">
          <span className="rounded-control bg-white/90 p-1">
            <ProviderIcon icon={provider.icon} color={provider.colorHex} className="size-4" />
          </span>
          {provider.name}
        </span>
        <span className="text-xs">{account ? lastFour(account) : ''}</span>
      </div>
      <p className="mt-5 text-xs">{t('available')}</p>
      <p className="text-3xl font-bold tabular">{figure}</p>
      <div className="mt-3 flex items-end justify-between text-xs">
        <span>{holder ?? ''}</span>
        <span>{credit.data ? t('limit', { amount: money(credit.data.maxLimit) }) : ''}</span>
      </div>
    </div>
  );
}

function Offers({
  providerId,
  providerName,
}: Readonly<{ providerId: string; providerName: string }>) {
  const t = useTranslations('lending.app.home');
  const money = useMoney();
  const price = usePriceText();
  const reason = useReason();
  const credit = useProviderCredit(providerId);
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-bold">{t('borrowFrom', { lender: providerName })}</h2>
        <p className="text-xs text-muted-foreground">
          {t('productsHelp', { lender: providerName })}
        </p>
      </div>
      {credit.isPending ? (
        <Skeleton className="h-28 w-full" />
      ) : credit.error || !credit.data ? (
        <Alert
          tone="danger"
          action={
            <Button size="sm" variant="outline" onClick={() => credit.refetch()}>
              <RefreshCw aria-hidden />
              {t('retry')}
            </Button>
          }
        >
          {t('creditFailed')}
        </Alert>
      ) : credit.data.offers.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">
          {t('noProducts', { lender: providerName })}
        </Card>
      ) : (
        credit.data.offers.map((offer) => (
          <Link key={offer.id} href={`/products/${offer.id}`} className="block">
            <Card className={cn('space-y-1 p-4 hover:bg-hover', !offer.eligible && 'opacity-75')}>
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 font-semibold">{offer.name}</p>
                <span className="flex shrink-0 items-center gap-1">
                  {offer.eligible ? (
                    <Badge tone={offer.requiresReview ? 'neutral' : 'success'} dot>
                      {offer.requiresReview ? t('reviewed') : t('instant')}
                    </Badge>
                  ) : null}
                  <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
                </span>
              </div>
              {offer.eligible && offer.example ? (
                <p className="text-sm">
                  {t('example', {
                    amount: money(offer.example.amount, credit.data.currency),
                    total: money(offer.example.totalRepayable, credit.data.currency),
                    days: offer.durationDays,
                  })}
                </p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {t('payments', { count: offer.installmentCount })} · {price.fee(offer.feeRule)} ·{' '}
                {price.interest(offer.interestRule)}
              </p>
              {offer.eligible ? (
                <p className="pt-1 text-sm">
                  {t('upTo')}{' '}
                  <span className="font-bold tabular">
                    {money(offer.available, credit.data.currency)}
                  </span>
                </p>
              ) : (
                <p className="pt-1 text-xs text-muted-foreground">
                  {reason(offer.reasonCode, offer.reasonParams, offer.reason)}
                </p>
              )}
              {offer.documentsNeeded ? (
                <p className="text-xs text-warning">
                  {offer.documentsWaiting
                    ? t('documentsWaiting', { count: offer.documentsWaiting })
                    : t('documentsNeeded', { count: offer.documentsNeeded })}
                </p>
              ) : null}
            </Card>
          </Link>
        ))
      )}
    </section>
  );
}

/** Shaped like the page, so the wait reads as "loading Home", not a grey block. */
function HomeSkeleton() {
  return (
    <div className="space-y-4" aria-busy>
      <Skeleton className="h-36 w-full rounded-surface" />
      <Skeleton className="h-8 w-2/3 rounded-pill" />
      <Skeleton className="h-32 w-full rounded-surface" />
      <Skeleton className="h-24 w-full rounded-surface" />
      <Skeleton className="h-24 w-full rounded-surface" />
    </div>
  );
}
