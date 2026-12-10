'use client';

import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ApiSchemas } from '@/shared/api';
import { cn } from '@/shared/lib/cn';
import { ProviderIcon } from '../components/shared/provider-icon';
import { daysBetween, useBorrowerDate } from './borrower-format';
import { DUE_SOON_DAYS } from './borrower-logic';
import { BorrowerStatus } from './borrower-status';
import { btn, card, fillOf, inkOf, Money, Pill, tintOf } from './mini/ui';

type Loan = ApiSchemas['LendingBorrowerLoan'];
type Lender = ApiSchemas['LendingBorrowerHome']['providers'][number];

/** Where a loan stands, as one pill: overdue, due soon, due on a date, or its status. */
export function LoanPill({ loan }: Readonly<{ loan: Loan }>) {
  const t = useTranslations('lending.app.loans');
  const date = useBorrowerDate();
  const next = loan.nextInstallment;
  if (loan.status !== 'ACTIVE') return <BorrowerStatus status={loan.status} />;
  if (loan.daysPastDue > 0) {
    return (
      <Pill tone="red">
        <AlertTriangle aria-hidden />
        {t('overdue', { days: loan.daysPastDue })}
      </Pill>
    );
  }
  if (!next) return <BorrowerStatus status={loan.status} />;
  const days = daysBetween(loan.asOf, next.dueDate);
  return (
    <Pill tone={days <= DUE_SOON_DAYS ? 'amber' : 'blue'}>
      {days <= 0 ? t('dueToday') : t('dueOn', { date: date(next.dueDate) })}
    </Pill>
  );
}

/**
 * A loan in the list, as gebeya-new's mini app shows one: the lender's mark,
 * where it stands, what is left to pay (or what was borrowed, once closed),
 * and for an open loan the way to its details and to repaying.
 */
export function LoanCard({ loan, lender }: Readonly<{ loan: Loan; lender?: Lender | null }>) {
  const t = useTranslations('lending.app.loans');
  const date = useBorrowerDate();
  const open = loan.status === 'ACTIVE';
  const color = lender?.colorHex;
  const started = loan.disbursementDate ?? loan.createdAt.slice(0, 10);
  // No repaying while the bank checks the money arrived, or a payment made at the bank.
  const checking = loan.payoutUnconfirmed
    ? t('payoutChecking')
    : loan.staffRepaymentPending
      ? t('paymentChecking')
      : null;
  return (
    <article className={cn(card, 'overflow-hidden')} aria-labelledby={`loan-${loan.id}`}>
      <Link
        href={`/loans/${loan.id}`}
        className="mini-pressable flex w-full items-start gap-3 p-4 text-start focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none focus-visible:ring-inset"
      >
        <span
          className="flex size-11 shrink-0 items-center justify-center rounded-2xl"
          style={{ backgroundColor: tintOf(color), color: inkOf(color) }}
          aria-hidden
        >
          <ProviderIcon icon={lender?.icon ?? 'Landmark'} color={inkOf(color)} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className="min-w-0">
              <span
                id={`loan-${loan.id}`}
                className="block truncate text-[15px] font-semibold text-stone-900"
              >
                {loan.productName}
              </span>
              <span className="block truncate text-[13px] text-stone-500">
                {loan.providerName} · {date(started)}
              </span>
            </span>
            <LoanPill loan={loan} />
          </span>
          <span className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-xs text-stone-500">{open ? t('leftToPay') : t('borrowed')}</span>
            <Money
              amount={open ? loan.outstanding.total : loan.principal}
              currency={loan.currency}
              className="text-lg font-extrabold text-stone-900"
            />
          </span>
        </span>
      </Link>
      {open ? (
        <div
          className={cn(
            'grid gap-2 border-t border-stone-100 px-4 py-3',
            checking ? 'grid-cols-1' : 'grid-cols-2',
          )}
        >
          {checking ? <p className="text-[13px] text-amber-800">{checking}</p> : null}
          <Link href={`/loans/${loan.id}`} className={cn(btn.outline, 'h-11')}>
            {t('viewDetails')}
          </Link>
          {checking ? null : (
            <Link
              href={`/loans/${loan.id}?pay=1`}
              className={cn(btn.primary, 'h-11')}
              style={fillOf(color)}
            >
              {t('repay')}
            </Link>
          )}
        </div>
      ) : null}
    </article>
  );
}
