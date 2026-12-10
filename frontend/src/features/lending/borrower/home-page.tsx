'use client';

import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  FileUp,
  Info,
  Landmark,
  Loader2,
  Phone,
  RefreshCw,
  Sparkles,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { ApiSchemas } from '@/shared/api';
import { cn } from '@/shared/lib/cn';
import { ProviderIcon } from '../components/shared/provider-icon';
import { useMoney } from '../hooks/use-money';
import {
  daysBetween,
  lastFour,
  useBorrowerDate,
  useInstallmentsText,
  usePriceText,
  useReason,
} from './borrower-format';
import { DUE_SOON_DAYS, mostUrgentLoan, nextPaymentInstallments } from './borrower-logic';
import { MiniHeader, MiniMain } from './mini/mini-shell';
import {
  brandColor,
  btn,
  card,
  EmptyState,
  fillOf,
  HexPattern,
  inkOf,
  isDark,
  MiniQueryError,
  Money,
  Notice,
  Pill,
  SectionHeading,
  Skeleton,
  tintOf,
  ToneIcon,
} from './mini/ui';
import { AccountChooser, mustChoose } from './account-chooser';
import { isBankChecking, useBranding, useHome, useMe, useProviderCredit } from './use-borrower-app';

type Home = ApiSchemas['LendingBorrowerHome'];
type HomeLoan = Home['loans'][number];
type Provider = Home['providers'][number];
type Offer = ApiSchemas['LendingProviderCredit']['offers'][number];

/**
 * The borrower's home, laid out like gebeya-new's mini-app dashboard: what to
 * pay next (whichever lender it is with), applications under review, then the
 * lenders as tabs, the chosen lender's card with the limit and what is
 * available, its loans, and its loan plans.
 */
export function BorrowerHomePage() {
  const t = useTranslations('lending.app.home');
  const tm = useTranslations('lending.app.me');
  const money = useMoney();
  const params = useSearchParams();
  const home = useHome();
  const me = useMe();
  const branding = useBranding();
  const [chosen, setChosen] = useState(params.get('lender') ?? '');
  // The account chooser: opened by "Change account", or by itself while a choice is owed.
  const [choosing, setChoosing] = useState(false);
  const [justChose, setJustChose] = useState<string | null>(null);
  const support = branding.data?.supportPhone;
  const header = (
    <MiniHeader
      brand
      right={
        support ? (
          <a
            href={`tel:${support}`}
            aria-label={tm('support', { phone: support })}
            className="mini-pressable flex size-10 items-center justify-center rounded-full text-stone-700 hover:bg-stone-100 focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none"
          >
            <Phone className="size-5" aria-hidden />
          </a>
        ) : null
      }
    />
  );

  if (home.isPending) {
    return (
      <>
        {header}
        <HomeSkeleton />
      </>
    );
  }
  if (home.error || !home.data) {
    return (
      <>
        {header}
        <MiniMain>
          <MiniQueryError error={home.error} onRetry={() => home.refetch()} />
        </MiniMain>
      </>
    );
  }

  const { providers, loans, pending, accounts } = home.data;
  const selected = providers.find((p) => p.id === chosen) ?? providers[0];
  const urgent = mostUrgentLoan(loans);
  const lenderOf = (id: string) => providers.find((p) => p.id === id) ?? null;
  if (!selected && !urgent) {
    return (
      <>
        {header}
        <MiniMain>
          <EmptyState
            tone="neutral"
            icon={<Landmark />}
            title={t('noLendersTitle')}
            text={t('noLenders')}
          />
        </MiniMain>
      </>
    );
  }

  const owed = loans.reduce((sum, l) => sum + l.outstanding.total, 0);
  const select = (id: string) => {
    setChosen(id);
    const next = new URLSearchParams(window.location.search);
    next.set('lender', id);
    window.history.replaceState(null, '', `?${next.toString()}`);
  };
  const mostOverdue = loans.some((l) => l.daysPastDue > 0) ? urgent : null;
  const inUse = accounts.find((a) => a.chosen) ?? null;
  // Several accounts and none chosen: asked once, and it cannot be skipped (until the answer is in).
  const required = mustChoose(accounts) && !accounts.some((a) => a.accountNumber === justChose);
  const lenderLoans = selected ? loans.filter((l) => l.providerId === selected.id) : [];

  return (
    <>
      {header}
      <MiniMain>
        {me.data?.isNpl ? (
          <Notice
            tone="red"
            role="alert"
            icon={<AlertTriangle />}
            action={
              mostOverdue ? (
                <Link href={`/loans/${mostOverdue.id}`} className={cn(btn.soft, 'h-9 bg-white')}>
                  {t('viewLoan')}
                </Link>
              ) : undefined
            }
          >
            {t('npl')}
          </Notice>
        ) : null}

        {urgent ? (
          <NextPayment loan={urgent} color={lenderOf(urgent.providerId)?.colorHex} />
        ) : null}

        {pending.length ? (
          <div className="space-y-2">
            {pending.map((a) => (
              <Link
                key={a.id}
                href={`/applications/${a.id}`}
                className={cn(
                  card,
                  'mini-pressable flex items-center gap-3 p-4 focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none',
                )}
              >
                <ToneIcon tone="amber">
                  <Clock />
                </ToneIcon>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-semibold text-stone-900">
                    {a.productName}
                  </span>
                  <span className="block text-[13px] text-stone-500">
                    {t(a.status === 'AWAITING_DOCUMENTS' ? 'waitingDocuments' : 'underReview', {
                      amount: money(a.amount),
                    })}
                  </span>
                </span>
                <ChevronRight
                  className="size-5 shrink-0 text-stone-400 rtl:rotate-180"
                  aria-hidden
                />
              </Link>
            ))}
          </div>
        ) : null}

        {selected ? (
          <>
            {providers.length > 1 ? (
              <LenderTabs providers={providers} selected={selected} onSelect={select} />
            ) : null}

            <LenderCard
              provider={selected}
              holder={me.data?.fullName ?? null}
              account={inUse?.accountNumber ?? null}
              onChangeAccount={() => setChoosing(true)}
            />

            {owed > 0 && loans.length > 1 ? (
              <p className="text-center text-[13px] text-stone-500">
                {t('owedEverywhere', { amount: money(owed) })}
              </p>
            ) : null}

            {lenderLoans.length ? (
              <section>
                <SectionHeading title={t('yourLoans', { lender: selected.name })} />
                <ul className={cn(card, 'divide-y divide-stone-100 overflow-hidden')}>
                  {lenderLoans.map((loan) => (
                    <li key={loan.id}>
                      <LoanRow loan={loan} />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <Offers provider={selected} />
          </>
        ) : null}

        <p className="flex items-center justify-center gap-1.5 pt-1 text-xs text-stone-500">
          <Sparkles className="size-3.5" aria-hidden />
          {t('repayEarly')}
        </p>
      </MiniMain>

      <AccountChooser
        open={choosing || required}
        onOpenChange={setChoosing}
        required={required}
        accounts={accounts}
        onChosen={setJustChose}
      />
    </>
  );
}

/**
 * What to pay next, across every lender: the amount that keeps the loan on
 * track (charges included), the lower figure for paying today, and a way to pay.
 */
function NextPayment({ loan, color }: Readonly<{ loan: HomeLoan; color?: string }>) {
  const t = useTranslations('lending.app.home');
  const money = useMoney();
  const date = useBorrowerDate();
  const installmentsText = useInstallmentsText();
  const next = loan.nextInstallment;
  const overdue = loan.daysPastDue > 0;
  const amount = overdue ? loan.amountDueNow : (next?.amount ?? 0);
  const days = next ? daysBetween(loan.asOf, next.dueDate) : 0;
  // Which installments the amount is for, as the Repay sheet and the payment screen say it.
  const covered = nextPaymentInstallments(loan);
  // Worked out by the server: everything due by then (overdue principal included), with the charges so far.
  const today = next?.payToday ?? amount;
  if (amount <= 0) return null;
  return (
    <section aria-labelledby="next-payment" className={cn(card, 'mini-rise overflow-hidden')}>
      <div className="flex items-start justify-between gap-3 p-4 pb-3">
        <div className="min-w-0">
          <h2
            id="next-payment"
            className="truncate text-[13px] font-semibold"
            style={{ color: inkOf(color) }}
          >
            {t('nextPayment', { lender: loan.providerName })}
          </h2>
          <Money
            amount={amount}
            currency={loan.currency}
            className="mt-1 block text-[28px] leading-tight font-extrabold text-stone-900"
          />
          <p className="mt-0.5 text-[13px] text-stone-600">
            {covered ? (
              <span className="font-semibold text-stone-800">{installmentsText(covered)} · </span>
            ) : null}
            {!overdue && next
              ? t('payBy', { date: date(next.dueDate), product: loan.productName })
              : loan.productName}
          </p>
        </div>
        {overdue ? (
          <Pill tone="red">
            <AlertTriangle aria-hidden />
            {t('overdueBy', { days: loan.daysPastDue })}
          </Pill>
        ) : (
          <Pill tone={days <= DUE_SOON_DAYS ? 'amber' : 'green'}>{t('dueIn', { days })}</Pill>
        )}
      </div>
      {!overdue && today < amount ? (
        <p className="mx-4 mb-3 rounded-2xl bg-emerald-50 px-3 py-2 text-[13px] font-medium text-emerald-800">
          {t('payToday', { amount: money(today) })}
        </p>
      ) : null}
      <div className="px-4 pb-4">
        {loan.payoutUnconfirmed || loan.staffRepaymentPending ? (
          // No repaying while the bank checks the money arrived, or a payment made at the bank.
          <Link href={`/loans/${loan.id}`} className={cn(btn.outline, 'w-full')}>
            {t(loan.payoutUnconfirmed ? 'payoutChecking' : 'paymentChecking')}
          </Link>
        ) : (
          <Link
            href={`/loans/${loan.id}?pay=1`}
            className={cn(btn.primary, 'w-full')}
            style={fillOf(color)}
          >
            <Wallet aria-hidden />
            {t('payNow')}
          </Link>
        )}
      </div>
    </section>
  );
}

/** The lenders as pills, the chosen one ringed in its colour (and spinning while its figures load). */
function LenderTabs({
  providers,
  selected,
  onSelect,
}: Readonly<{ providers: Provider[]; selected: Provider; onSelect: (id: string) => void }>) {
  const t = useTranslations('lending.app.home');
  const credit = useProviderCredit(selected.id);
  return (
    <div
      role="group"
      aria-label={t('lenders')}
      className="mini-no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-0.5"
    >
      {providers.map((p) => {
        const active = p.id === selected.id;
        return (
          <button
            key={p.id}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(p.id)}
            className="mini-pressable flex h-12 shrink-0 items-center gap-2 rounded-full bg-white ps-1.5 pe-4 ring-1 ring-stone-200 ring-inset focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none"
            style={active ? { boxShadow: `inset 0 0 0 2px ${brandColor(p.colorHex)}` } : undefined}
          >
            <span
              className="flex size-9 items-center justify-center rounded-full"
              style={{ backgroundColor: tintOf(p.colorHex), color: inkOf(p.colorHex) }}
            >
              {active && credit.isFetching ? (
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <ProviderIcon icon={p.icon} color={inkOf(p.colorHex)} className="size-4" />
              )}
            </span>
            <span
              className={cn('text-sm font-semibold', active ? 'text-stone-900' : 'text-stone-600')}
            >
              {p.name}
            </span>
            {p.openLoans ? (
              <span className="text-xs text-stone-500 tabular-nums">({p.openLoans})</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The chosen lender's card, in its colour with gebeya-new's honeycomb: the
 * borrower, their account, the limit and what they can borrow now (each can
 * be hidden), and progress while the bank's records are read.
 */
function LenderCard({
  provider,
  holder,
  account,
  onChangeAccount,
}: Readonly<{
  provider: Provider;
  holder: string | null;
  /** The account in use (chosen, or the only one); null while none is. */
  account: string | null;
  onChangeAccount: () => void;
}>) {
  const t = useTranslations('lending.app.home');
  const ta = useTranslations('lending.app.accounts');
  const money = useMoney();
  const credit = useProviderCredit(provider.id);
  const color = brandColor(provider.colorHex);
  const dark = isDark(color);
  const line = dark ? 'rgba(255,255,255,0.25)' : 'rgba(28,25,23,0.12)';
  const checking = credit.data?.offers.some(isBankChecking) ?? false;
  const figure = (minor: number | undefined) =>
    credit.data && minor !== undefined ? money(minor, credit.data.currency) : '—';
  return (
    <section
      aria-label={t('cardLabel', { lender: provider.name })}
      className="mini-rise relative overflow-hidden rounded-3xl p-4 shadow-sm"
      style={fillOf(color)}
    >
      <HexPattern className="opacity-[0.12]" />
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-medium opacity-80">
            <span className="rounded-md bg-white/90 p-0.5">
              <ProviderIcon icon={provider.icon} color={inkOf(color)} className="size-3.5" />
            </span>
            {provider.name}
          </p>
          {holder ? <p className="mt-1.5 truncate text-[15px] font-semibold">{holder}</p> : null}
          {account ? (
            <p className="font-mono text-sm tracking-wide opacity-90">{lastFour(account)}</p>
          ) : (
            <p className="text-sm opacity-80">{ta('noAccount')}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onChangeAccount}
          className="mini-pressable shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold focus-visible:ring-2 focus-visible:ring-current focus-visible:outline-none"
          style={{ backgroundColor: dark ? 'rgba(255,255,255,0.2)' : 'rgba(28,25,23,0.1)' }}
        >
          {account ? ta('change') : ta('choose')}
        </button>
      </div>
      <div
        className="relative mt-4 grid grid-cols-2 gap-3 border-t pt-3"
        style={{ borderColor: line }}
      >
        <LimitFigure
          label={t('maxLimit')}
          value={figure(credit.data?.maxLimit)}
          loading={credit.isPending}
          veil={line}
        />
        <LimitFigure
          label={t('available')}
          value={figure(credit.data?.available)}
          loading={credit.isPending}
          veil={line}
          alignEnd
        />
      </div>
      {checking ? (
        <p role="status" className="relative mt-3 flex items-center gap-2 text-xs opacity-85">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          {t('checking')}
        </p>
      ) : null}
    </section>
  );
}

/** One of the card's two figures, with its show/hide eye. */
function LimitFigure({
  label,
  value,
  loading,
  veil,
  alignEnd,
}: Readonly<{ label: string; value: string; loading: boolean; veil: string; alignEnd?: boolean }>) {
  const t = useTranslations('lending.app.home');
  const [shown, setShown] = useState(true);
  return (
    <div className={cn('min-w-0', alignEnd && 'text-end')}>
      <div className={cn('flex items-center gap-1.5', alignEnd && 'justify-end')}>
        <p className="text-xs font-medium opacity-75">{label}</p>
        <button
          type="button"
          onClick={() => setShown((v) => !v)}
          aria-label={
            shown
              ? t('hide', { label: label.toLocaleLowerCase() })
              : t('show', { label: label.toLocaleLowerCase() })
          }
          aria-pressed={!shown}
          className="flex size-6 items-center justify-center rounded-full opacity-75 hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-current focus-visible:outline-none"
        >
          {shown ? (
            <Eye className="size-3.5" aria-hidden />
          ) : (
            <EyeOff className="size-3.5" aria-hidden />
          )}
        </button>
      </div>
      {loading ? (
        <div
          className={cn(
            'mt-1 h-7 w-28 animate-pulse rounded-lg motion-reduce:animate-none',
            alignEnd && 'ms-auto',
          )}
          style={{ backgroundColor: veil }}
          aria-hidden
        />
      ) : (
        <p className="truncate text-xl font-extrabold tracking-tight tabular-nums">
          {shown ? value : '••••••'}
        </p>
      )}
    </div>
  );
}

/** An open loan with the chosen lender, in one line: what is owed and what comes next. */
function LoanRow({ loan }: Readonly<{ loan: HomeLoan }>) {
  const t = useTranslations('lending.app.loans');
  const money = useMoney();
  const date = useBorrowerDate();
  const next = loan.nextInstallment;
  return (
    <Link
      href={`/loans/${loan.id}`}
      className="mini-pressable flex items-center gap-3 px-4 py-3.5 focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none focus-visible:ring-inset"
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-semibold text-stone-900">
          {loan.productName}
        </span>
        <span
          className={cn(
            'block truncate text-[13px]',
            loan.daysPastDue > 0 ? 'font-semibold text-red-700' : 'text-stone-500',
          )}
        >
          {loan.daysPastDue > 0
            ? t('overdue', { days: loan.daysPastDue })
            : next
              ? t('nextDue', { amount: money(next.amount), date: date(next.dueDate) })
              : loan.loanNumber}
        </span>
      </span>
      <Money
        amount={loan.outstanding.total}
        currency={loan.currency}
        className="shrink-0 text-[15px] font-bold text-stone-900"
      />
      <ChevronRight className="size-5 shrink-0 text-stone-400 rtl:rotate-180" aria-hidden />
    </Link>
  );
}

/** The chosen lender's loan plans. */
function Offers({ provider }: Readonly<{ provider: Provider }>) {
  const t = useTranslations('lending.app.home');
  const credit = useProviderCredit(provider.id);
  return (
    <section>
      <SectionHeading
        title={t('loanPlans')}
        subtitle={t('productsHelp', { lender: provider.name })}
      />
      {credit.isPending ? (
        <div className="space-y-3" aria-hidden>
          <Skeleton className="h-36 rounded-3xl" />
          <Skeleton className="h-36 rounded-3xl" />
        </div>
      ) : credit.error || !credit.data ? (
        <Notice
          tone="red"
          icon={<Info />}
          action={
            <button
              type="button"
              className={cn(btn.soft, 'h-9 bg-white')}
              onClick={() => credit.refetch()}
            >
              <RefreshCw aria-hidden />
              {t('retry')}
            </button>
          }
        >
          {t('creditFailed')}
        </Notice>
      ) : credit.data.offers.length === 0 ? (
        <EmptyState
          tone="neutral"
          icon={<Landmark />}
          title={t('noPlans')}
          text={t('noProducts', { lender: provider.name })}
        />
      ) : (
        <div className="space-y-3">
          {credit.data.offers.map((offer) => (
            <OfferCard
              key={offer.id}
              offer={offer}
              provider={provider}
              currency={credit.data.currency}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * A loan plan, as gebeya-new's product card: what it is and how long it runs,
 * what the borrower can have of it (or why not), what ETB 1,000 costs, and
 * its fees and terms on request; Apply in the lender's colour.
 */
function OfferCard({
  offer,
  provider,
  currency,
}: Readonly<{ offer: Offer; provider: Provider; currency: string }>) {
  const t = useTranslations('lending.app.home');
  const money = useMoney();
  const price = usePriceText();
  const reason = useReason();
  const [open, setOpen] = useState(false);
  const checking = isBankChecking(offer);
  const titleId = `offer-${offer.id}`;
  const termsId = `offer-terms-${offer.id}`;
  const terms = [
    t('amountRange', {
      min: money(offer.minAmount, currency),
      max: money(offer.maxAmount, currency),
    }),
    price.fee(offer.feeRule),
    price.interest(offer.interestRule),
  ];
  return (
    <article aria-labelledby={titleId} className={cn(card, 'p-4')}>
      <div className="flex items-start gap-3">
        <span
          className="flex size-11 shrink-0 items-center justify-center rounded-2xl"
          style={{ backgroundColor: tintOf(provider.colorHex), color: inkOf(provider.colorHex) }}
          aria-hidden
        >
          <ProviderIcon icon={provider.icon} color={inkOf(provider.colorHex)} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 id={titleId} className="text-[15px] font-bold text-stone-900">
              {offer.name}
            </h3>
            {offer.eligible ? (
              <Pill tone={offer.requiresReview ? 'neutral' : 'green'}>
                {offer.requiresReview ? t('reviewed') : t('instant')}
              </Pill>
            ) : null}
          </div>
          <p className="mt-0.5 text-[13px] text-stone-600">
            {t('term', { days: offer.durationDays, count: offer.installmentCount })}
          </p>
          {offer.eligible ? (
            <p className="mt-1 text-[13px] font-semibold text-emerald-700">
              {t('upToAvailable', { amount: money(offer.available, currency) })}
            </p>
          ) : null}
          {offer.eligible && offer.example ? (
            <p className="mt-1 text-xs text-stone-500">
              {t('example', {
                amount: money(offer.example.amount, currency),
                total: money(offer.example.totalRepayable, currency),
                days: offer.durationDays,
              })}
            </p>
          ) : null}
        </div>
      </div>

      {checking ? (
        <Notice
          tone="blue"
          className="mt-3"
          icon={<Loader2 className="animate-spin motion-reduce:animate-none" />}
        >
          {reason(offer.reasonCode, offer.reasonParams, offer.reason)}
        </Notice>
      ) : !offer.eligible ? (
        <Notice tone="amber" className="mt-3" icon={<Info />}>
          {reason(offer.reasonCode, offer.reasonParams, offer.reason)}
        </Notice>
      ) : offer.documentsNeeded > offer.documentsWaiting ? (
        // Some are still to be sent: applying waits on the borrower.
        <Notice tone="amber" className="mt-3" icon={<FileUp />}>
          {t('documentsNeeded', { count: offer.documentsNeeded - offer.documentsWaiting })}
        </Notice>
      ) : offer.documentsWaiting ? (
        // All sent, some being checked: they can apply now.
        <Notice tone="blue" className="mt-3" icon={<Clock />}>
          {t('documentsWaiting', { count: offer.documentsWaiting })}
        </Notice>
      ) : null}

      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={termsId}
          className="flex items-center gap-1 rounded-full py-1 text-[13px] font-semibold text-stone-600 focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none"
        >
          {t('feesAndTerms')}
          <ChevronDown
            className={cn('size-4 transition-transform', open && 'rotate-180')}
            aria-hidden
          />
        </button>
        {offer.eligible ? (
          <Link
            href={`/products/${offer.id}?lender=${provider.id}`}
            className={btn.small}
            style={fillOf(provider.colorHex)}
            aria-describedby={titleId}
          >
            {t('apply')}
          </Link>
        ) : (
          <button type="button" disabled className={btn.small} aria-describedby={titleId}>
            {checking ? (
              <Loader2
                className="animate-spin motion-reduce:animate-none"
                aria-label={t('checkingShort')}
              />
            ) : (
              t('apply')
            )}
          </button>
        )}
      </div>

      {open ? (
        <ul
          id={termsId}
          className="mt-3 space-y-1.5 rounded-2xl bg-stone-50 p-3 text-[13px] text-stone-700"
        >
          {terms.map((text) => (
            <li key={text} className="flex items-start gap-2">
              <Check className="mt-0.5 size-3.5 shrink-0 text-stone-400" aria-hidden />
              {text}
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}

/** Shaped like the page, so the wait reads as "loading Home", not a grey block. */
function HomeSkeleton() {
  return (
    <MiniMain busy>
      <div className="flex gap-2">
        <Skeleton className="h-12 w-36 rounded-full" />
        <Skeleton className="h-12 w-36 rounded-full" />
      </div>
      <Skeleton className="h-44 rounded-3xl" />
      <Skeleton className="h-6 w-40 rounded-full" />
      <Skeleton className="h-36 rounded-3xl" />
      <Skeleton className="h-36 rounded-3xl" />
    </MiniMain>
  );
}
