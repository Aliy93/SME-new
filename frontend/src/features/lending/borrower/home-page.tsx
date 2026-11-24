'use client';

import { AlertTriangle, ChevronRight, Clock, HelpCircle, RefreshCw, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Alert, Skeleton } from '@/shared/ui/feedback';
import { ProviderIcon } from '../components/shared/provider-icon';
import { QueryError } from '../components/shared/query-error';
import { useMoney } from '../hooks/use-money';
import { maskAccount } from '../lib/format';
import { LoanCard } from './loan-card';
import { useBranding, useHome, useMe, useProviderCredit } from './use-borrower-app';

/**
 * The borrower's home: their lenders, the credit each offers them, loans and
 * applications with the lender chosen, and its products to apply for.
 */
export function BorrowerHomePage() {
  const t = useTranslations('lending.app.home');
  const money = useMoney();
  const params = useSearchParams();
  const home = useHome();
  const me = useMe();
  const branding = useBranding();
  const [chosen, setChosen] = useState(params.get('lender') ?? '');

  if (home.isPending) return <Skeleton className="h-64 w-full" />;
  if (home.error || !home.data)
    return <QueryError error={home.error} onRetry={() => home.refetch()} />;
  const { providers, loans, pending, accounts } = home.data;
  const selected = providers.find((p) => p.id === chosen) ?? providers[0];
  if (!selected) return <Alert tone="info">{t('noLenders')}</Alert>;

  const owed = loans.reduce((sum, l) => sum + l.outstanding.total, 0);
  const select = (id: string) => {
    setChosen(id);
    const next = new URLSearchParams(window.location.search);
    next.set('lender', id);
    window.history.replaceState(null, '', `?${next.toString()}`);
  };

  return (
    <div className="space-y-4">
      {me.data?.isNpl ? (
        <Alert tone="danger">
          <span className="flex gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t('npl')}
          </span>
        </Alert>
      ) : null}

      {providers.length > 1 ? (
        <div
          role="tablist"
          aria-label={t('lenders')}
          className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
        >
          {providers.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={p.id === selected.id}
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

      {owed > 0 ? (
        <p className="rounded-control bg-surface-muted px-3 py-2 text-center text-xs text-muted-foreground">
          {t('owedEverywhere', { amount: money(owed) })}
        </p>
      ) : null}

      {pending
        .filter((a) => a.providerId === selected.id)
        .map((a) => (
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

function CreditCard({
  provider,
  holder,
  account,
}: Readonly<{
  provider: { id: string; name: string; colorHex: string; icon: string };
  holder: string | null;
  account: string | null;
}>) {
  const t = useTranslations('lending.app.home');
  const money = useMoney();
  const credit = useProviderCredit(provider.id);
  return (
    <div
      className="rounded-surface p-5 text-white shadow-card"
      style={{ background: provider.colorHex }}
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 font-semibold">
          <span className="rounded-control bg-white/90 p-1">
            <ProviderIcon icon={provider.icon} color={provider.colorHex} className="size-4" />
          </span>
          {provider.name}
        </span>
        <span className="text-xs opacity-80">{account ? maskAccount(account) : ''}</span>
      </div>
      <p className="mt-5 text-xs opacity-80">{t('available')}</p>
      <p className="text-3xl font-bold tabular">
        {credit.data ? money(credit.data.available, credit.data.currency) : '…'}
      </p>
      <div className="mt-3 flex items-end justify-between text-xs opacity-90">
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
  const credit = useProviderCredit(providerId);
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-bold">{t('products')}</h2>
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
            <Card className={cn('p-4 hover:bg-hover', !offer.eligible && 'opacity-75')}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">{offer.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('term', { days: offer.durationDays, count: offer.installmentCount })} ·{' '}
                    {offer.serviceFee} · {offer.interest}
                  </p>
                </div>
                <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
              </div>
              {offer.eligible ? (
                <p className="mt-2 text-sm">
                  {t('upTo')}{' '}
                  <span className="font-bold tabular">
                    {money(offer.available, credit.data.currency)}
                  </span>
                </p>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">{offer.reason}</p>
              )}
              {offer.documentsNeeded ? (
                <p className="mt-1 text-xs text-warning">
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
