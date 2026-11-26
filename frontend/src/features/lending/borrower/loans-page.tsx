'use client';

import { HandCoins, ReceiptText } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { cn } from '@/shared/lib/cn';
import { useMoney } from '../hooks/use-money';
import { repaidSoFar } from './borrower-logic';
import { LoanCard } from './loan-card';
import { MiniHeader, MiniMain } from './mini/mini-shell';
import { btn, EmptyState, MiniQueryError, Money, Skeleton } from './mini/ui';
import { useBorrowerLoans, useKnownLenders } from './use-borrower-app';

type Tab = 'active' | 'closed';

/**
 * Every loan the borrower has had, as gebeya-new's mini app lists them: what
 * is left to pay over all of them, then open and closed loans on two tabs.
 */
export function BorrowerLoansPage() {
  const t = useTranslations('lending.app.loans');
  const money = useMoney();
  const loans = useBorrowerLoans();
  const lenders = useKnownLenders();
  const [tab, setTab] = useState<Tab>('active');
  const header = <MiniHeader title={t('title')} />;

  if (loans.isPending) {
    return (
      <>
        {header}
        <MiniMain busy>
          <Skeleton className="h-40 rounded-3xl" />
          <Skeleton className="h-12 rounded-full" />
          <Skeleton className="h-36 rounded-3xl" />
          <Skeleton className="h-36 rounded-3xl" />
        </MiniMain>
      </>
    );
  }
  if (loans.error || !loans.data) {
    return (
      <>
        {header}
        <MiniMain>
          <MiniQueryError error={loans.error} onRetry={() => loans.refetch()} />
        </MiniMain>
      </>
    );
  }

  const all = loans.data;
  const open = all.filter((l) => l.status === 'ACTIVE' || l.status === 'PENDING_DISBURSEMENT');
  const closed = all.filter((l) => !open.includes(l));
  const shown = tab === 'active' ? open : closed;
  const currency = all[0]?.currency;
  const owed = open.reduce((sum, l) => sum + l.outstanding.total, 0);
  const borrowed = all.reduce((sum, l) => sum + l.principal, 0);
  const repaid = all.reduce((sum, l) => sum + repaidSoFar(l.lifetime), 0);
  // /loans names the lender; its colour and mark come from the home screen's list.
  const lenderOf = (name: string) => lenders.find((p) => p.name === name) ?? null;

  return (
    <>
      {header}
      <MiniMain>
        <section
          aria-label={t('summary')}
          className="mini-rise rounded-3xl bg-stone-900 p-5 text-white shadow-sm"
        >
          <p className="text-[13px] text-white/70">{t('leftToPay')}</p>
          <Money
            amount={owed}
            currency={currency}
            className="block text-[30px] leading-tight font-extrabold"
          />
          <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-white/15 pt-3 text-[13px]">
            <div className="min-w-0">
              <dt className="text-white/60">{t('borrowed')}</dt>
              <dd className="truncate font-semibold tabular-nums">{money(borrowed, currency)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-white/60">{t('repaid')}</dt>
              <dd className="truncate font-semibold tabular-nums">{money(repaid, currency)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-white/60">{t('count')}</dt>
              <dd className="font-semibold tabular-nums">{all.length}</dd>
            </div>
          </dl>
        </section>

        <div className="grid grid-cols-2 rounded-full bg-stone-200/70 p-1" role="tablist">
          {(
            [
              ['active', t('activeCount', { count: open.length })],
              ['closed', t('closedCount', { count: closed.length })],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              id={`loans-tab-${value}`}
              type="button"
              role="tab"
              aria-selected={tab === value}
              aria-controls="loans-panel"
              onClick={() => setTab(value)}
              className={cn(
                'h-10 rounded-full text-sm font-semibold transition focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none',
                tab === value ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          id="loans-panel"
          role="tabpanel"
          aria-labelledby={`loans-tab-${tab}`}
          className="space-y-3"
        >
          {shown.length > 0 ? (
            shown.map((loan) => (
              <LoanCard key={loan.id} loan={loan} lender={lenderOf(loan.providerName)} />
            ))
          ) : tab === 'active' ? (
            <EmptyState
              icon={<HandCoins />}
              title={t('noActive')}
              text={all.length === 0 ? t('none') : t('noActiveHelp')}
              action={
                <Link href="/home" className={cn(btn.primary, 'w-full')}>
                  {t('seePlans')}
                </Link>
              }
            />
          ) : (
            <EmptyState
              tone="neutral"
              icon={<ReceiptText />}
              title={t('noClosed')}
              text={t('noClosedHelp')}
            />
          )}
        </div>
      </MiniMain>
    </>
  );
}
