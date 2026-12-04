'use client';

import {
  AlertCircle,
  Clock,
  Landmark,
  Loader2,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useFormats } from '@/features/settings/hooks/use-settings';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
import { Checkbox } from '@/shared/ui/choice';
import { toast } from '@/shared/ui/toaster';
import { useMoney } from '../hooks/use-money';
import {
  cleanAmount,
  lastFour,
  parseAmount,
  useBorrowerDate,
  usePenaltyText,
  useReason,
} from './borrower-format';
import { inRange, quickPicks } from './borrower-logic';
import { AccountChooser, mustChoose } from './account-chooser';
import { DocumentList } from './document-list';
import { BankChecking } from './bank-checking';
import { ActionBar, MiniHeader, MiniMain } from './mini/mini-shell';
import {
  brandColor,
  btn,
  card,
  fillOf,
  inkOf,
  MiniQueryError,
  MiniSheet,
  Money,
  Notice,
  Row,
  SectionHeading,
  Skeleton,
  SuccessMark,
  tintOf,
  ToneIcon,
} from './mini/ui';
import {
  isBankChecking,
  useApply,
  useEligibility,
  useKnownLenders,
  useQuote,
  useRefreshAccounts,
} from './use-borrower-app';

type Eligibility = ApiSchemas['LendingBorrowerEligibility'];
type Submitted = ApiSchemas['LendingApplicationSubmitted'];
/** Money in minor units, like the rest of the API. */
type Quote = ApiSchemas['LendingQuote'];
type Sheet = 'terms' | 'confirm' | 'accounts' | null;

/**
 * Applying for one product, as gebeya-new's loan calculator: whether the
 * borrower qualifies and for how much, the documents it needs, the amount in
 * large type with what it will cost (worked out as they type, dates and late
 * charges included), the account the money goes to and the lender's terms;
 * then a confirmation, and the outcome. `?lender=` (from the home screen)
 * gives the lender's colour.
 *
 * Applying needs every document sent, not approved: while any is still being
 * checked the application waits and goes ahead by itself once they are.
 */
export function ApplyPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.app.apply');
  const td = useTranslations('lending.app.documents');
  const te = useTranslations('errors');
  const params = useSearchParams();
  const money = useMoney();
  const { format } = useFormats();
  const reason = useReason();
  const eligibility = useEligibility(id);
  const quote = useQuote();
  const apply = useApply();
  const refresh = useRefreshAccounts();
  const lenderId = params.get('lender');
  const lender = useKnownLenders().find((p) => p.id === lenderId) ?? null;
  const color = brandColor(lender?.colorHex);
  const [amount, setAmount] = useState('');
  const [settled, setSettled] = useState('');
  const [justChose, setJustChose] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  // Terms opened by "Review and apply" go on to the confirmation once agreed.
  const [confirmAfterTerms, setConfirmAfterTerms] = useState(false);
  const [result, setResult] = useState<Submitted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const e = eligibility.data;
  const { mutate: requestQuote, reset: resetQuote } = quote;

  useEffect(() => {
    if (!e) return;
    setAccepted((current) => current || Boolean(e.terms?.alreadyAccepted));
  }, [e]);

  // The cost follows the amount: worked out once typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => setSettled(cleanAmount(amount)), 400);
    return () => clearTimeout(timer);
  }, [amount]);
  useEffect(() => {
    if (!e?.eligible || !inRange(settled, e)) {
      resetQuote();
      return;
    }
    requestQuote({ productId: id, amount: settled });
  }, [settled, e, id, requestQuote, resetQuote]);

  const backHref = lender ? `/home?lender=${encodeURIComponent(lender.id)}` : '/home';
  const header = (
    <MiniHeader back={backHref} title={e?.product?.name ?? t('title')} subtitle={lender?.name} />
  );

  if (result) {
    return (
      <Outcome
        result={result}
        amount={cleanAmount(amount)}
        product={e?.product?.name ?? null}
        color={color}
      />
    );
  }
  if (eligibility.isPending) {
    return (
      <>
        {header}
        <ApplySkeleton />
      </>
    );
  }
  if (eligibility.error || !e) {
    return (
      <>
        {header}
        <MiniMain>
          <MiniQueryError error={eligibility.error} onRetry={() => eligibility.refetch()} />
        </MiniMain>
      </>
    );
  }

  const clean = cleanAmount(amount);
  const valid = inRange(clean, e);
  const typed = amount !== '';
  // Only a quote worked out for the amount in the field is ever shown.
  const shownQuote =
    quote.variables?.amount === clean && quote.data ? (quote.data.data as Quote) : undefined;
  // The account in use: the borrower's choice, saved on the server (or their only account).
  const chosen = e.accounts.find((a) => a.chosen) ?? null;
  const account = chosen?.accountNumber ?? '';
  const chooseNow =
    mustChoose(e.accounts) && !e.accounts.some((a) => a.accountNumber === justChose);
  // Documents still being checked do not stop applying: the application waits for them.
  const waiting = !e.documentsReady;
  const missing = !e.documentsSent
    ? t('missing.documents')
    : !valid
      ? t('missing.amount')
      : !account
        ? t('missing.account')
        : !shownQuote
          ? t('missing.quote')
          : null;
  const canApply = e.eligible && !missing;
  const picks = quickPicks(e.minAmount, e.maxAmount);
  const currency = shownQuote?.currency ?? format.currencyCode;

  const review = () => {
    setError(null);
    // The lender's terms come first when they have not been accepted yet.
    const termsFirst = Boolean(e.terms && !accepted);
    setConfirmAfterTerms(termsFirst);
    setSheet(termsFirst ? 'terms' : 'confirm');
  };
  const loadAccounts = async () => {
    try {
      await refresh.mutateAsync();
      await eligibility.refetch();
    } catch (err) {
      toast.error(describeError(err, te).message);
    }
  };
  const submit = async () => {
    setError(null);
    try {
      const res = await apply.mutateAsync({
        productId: id,
        amount: clean,
        accountNumber: account,
        acceptedTermsId: e.terms?.id ?? null,
      });
      setSheet(null);
      setResult(res.data as Submitted);
    } catch (err) {
      setSheet(null);
      setError(describeError(err, te).message);
    }
  };

  return (
    <>
      {header}
      <MiniMain>
        {e.eligible ? null : isBankChecking(e) ? (
          <BankChecking title={t('checking')}>{t('checkingHelp')}</BankChecking>
        ) : (
          <div className="mini-rise flex items-start gap-3 rounded-3xl bg-red-50 p-5 text-red-900">
            <AlertCircle className="mt-0.5 size-5 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="font-semibold">{t('notEligible')}</p>
              <p className="mt-1 text-sm">{reason(e.reasonCode, e.reasonParams, e.reason)}</p>
            </div>
          </div>
        )}

        {e.eligible && e.documents.length ? (
          <section>
            <SectionHeading
              title={t('documents')}
              subtitle={
                e.documentsReady
                  ? t('documentsReady')
                  : e.documentsSent
                    ? t('documentsChecking')
                    : t('documentsHelp')
              }
            />
            {!e.documentsReady && e.reviewHours > 0 ? (
              <p className="mb-2 px-1 text-[13px] text-stone-500">
                {td('reviewTime', { hours: e.reviewHours })}
              </p>
            ) : null}
            <DocumentList
              items={e.documentsReady ? e.documents : e.documents.filter((d) => !d.satisfied)}
            />
          </section>
        ) : null}

        {e.eligible ? (
          <>
            <section className={cn(card, 'mini-rise p-5')}>
              <p className="text-[13px] font-semibold" style={{ color: inkOf(color) }}>
                {e.product?.name}
              </p>
              <label
                htmlFor="apply-amount"
                className="mt-3 block text-xs font-medium text-stone-500"
              >
                {t('amount')}
              </label>
              <div
                className="mt-1 flex items-baseline gap-2 border-b-2 pb-1 transition-colors"
                style={{ borderColor: typed && !valid ? '#dc2626' : color }}
              >
                <input
                  id="apply-amount"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  value={amount}
                  onChange={(ev) => setAmount(ev.target.value)}
                  aria-invalid={typed && !valid}
                  aria-describedby="apply-amount-help"
                  className="w-full min-w-0 bg-transparent text-[34px] font-extrabold text-stone-900 tabular-nums outline-none placeholder:text-stone-300"
                />
                <span className="text-lg font-semibold text-stone-500">{currency}</span>
              </div>
              <p
                id="apply-amount-help"
                className={cn(
                  'mt-2 text-[13px]',
                  typed && !valid ? 'text-red-600' : 'text-stone-500',
                )}
              >
                {typed && !valid
                  ? t('outOfRange', { min: money(e.minAmount), max: money(e.maxAmount) })
                  : t('range', { min: money(e.minAmount), max: money(e.maxAmount) })}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {picks.map((pick) => (
                  <PickButton
                    key={pick}
                    on={parseAmount(amount) === pick}
                    onClick={() => setAmount(String(pick))}
                  >
                    {money(pick * 100)}
                  </PickButton>
                ))}
                <PickButton
                  on={Math.round(parseAmount(amount) * 100) === e.maxAmount}
                  onClick={() => setAmount(String(e.maxAmount / 100))}
                >
                  {t('max', { amount: money(e.maxAmount) })}
                </PickButton>
              </div>
            </section>

            <CostSummary
              quote={shownQuote}
              working={valid && quote.isPending}
              failed={valid && quote.isError ? describeError(quote.error, te).message : null}
              onRetry={() => requestQuote({ productId: id, amount: clean })}
              requiresReview={e.product?.requiresReview ?? false}
              waiting={waiting}
              hasAmount={valid}
              color={color}
            />

            <AccountCard
              chosen={chosen}
              hasAccounts={e.accounts.length > 0}
              onChange={() => setSheet('accounts')}
              onLoad={loadAccounts}
              loading={refresh.isPending}
            />

            {e.terms ? (
              <section className={cn(card, 'flex items-center gap-3 p-4')}>
                <ToneIcon tone={accepted ? 'green' : 'neutral'}>
                  {accepted ? <ShieldCheck /> : <ScrollText />}
                </ToneIcon>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-semibold text-stone-900">{t('terms')}</p>
                  <p className="text-[13px] text-stone-500">
                    {accepted ? t('termsAccepted') : t('termsHelp')}
                  </p>
                </div>
                <button
                  type="button"
                  className={btn.link}
                  onClick={() => {
                    setConfirmAfterTerms(false);
                    setSheet('terms');
                  }}
                >
                  {t('read')}
                </button>
              </section>
            ) : null}

            {error ? (
              <Notice tone="red" role="alert" icon={<AlertCircle />}>
                {error}
              </Notice>
            ) : null}
          </>
        ) : null}
      </MiniMain>

      {e.eligible ? (
        <ActionBar spacer={missing ? 'h-36' : 'h-28'}>
          {missing ? (
            <p role="status" className="mb-2 text-center text-[13px] font-medium text-amber-800">
              {missing}
            </p>
          ) : null}
          <button
            type="button"
            className={cn(btn.primary, 'w-full')}
            disabled={!canApply}
            style={canApply ? fillOf(color) : undefined}
            onClick={review}
          >
            {t('reviewApply')}
          </button>
        </ActionBar>
      ) : null}

      {e.terms ? (
        <TermsSheet
          open={sheet === 'terms'}
          onOpenChange={(open) => setSheet(open ? 'terms' : null)}
          content={e.terms.content}
          lender={lender?.name ?? null}
          accepted={accepted}
          color={color}
          onAgree={() => {
            setAccepted(true);
            // Agreeing on the way to applying goes on to the confirmation.
            setSheet(confirmAfterTerms && canApply ? 'confirm' : null);
            setConfirmAfterTerms(false);
          }}
        />
      ) : null}
      {shownQuote ? (
        <MiniSheet
          open={sheet === 'confirm'}
          onOpenChange={(open) => (apply.isPending ? undefined : setSheet(open ? 'confirm' : null))}
          title={t('confirm.title')}
          description={t('confirm.description')}
          footer={
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={btn.outline}
                disabled={apply.isPending}
                onClick={() => setSheet(null)}
              >
                {t('confirm.change')}
              </button>
              <button
                type="button"
                className={btn.primary}
                style={apply.isPending ? undefined : fillOf(color)}
                disabled={apply.isPending}
                onClick={submit}
              >
                {apply.isPending ? (
                  <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                ) : null}
                {t('confirm.submit')}
              </button>
            </div>
          }
        >
          <ConfirmRows
            quote={shownQuote}
            account={account}
            requiresReview={e.product?.requiresReview ?? false}
            waiting={waiting}
          />
          {waiting ? (
            <Notice tone="blue" icon={<Clock />} className="mt-3">
              {e.product?.requiresReview ? t('confirm.waitingReview') : t('confirm.waitingInstant')}
            </Notice>
          ) : null}
        </MiniSheet>
      ) : null}
      {e.eligible ? (
        <AccountChooser
          open={sheet === 'accounts' || chooseNow}
          onOpenChange={(open) => setSheet(open ? 'accounts' : null)}
          required={chooseNow}
          accounts={e.accounts}
          onChosen={setJustChose}
        />
      ) : null}
    </>
  );
}

function PickButton({
  on,
  onClick,
  children,
}: Readonly<{ on: boolean; onClick: () => void; children: ReactNode }>) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        btn.chip,
        on
          ? 'bg-stone-900 text-white ring-stone-900'
          : 'bg-stone-100 text-stone-700 ring-transparent hover:bg-stone-200',
      )}
    >
      {children}
    </button>
  );
}

/**
 * What the loan costs, always on screen and kept to the amount in the field:
 * what they get, the fee and interest, when the money arrives and what paying
 * late adds; then what they repay and by when, in the lender's tint.
 */
/** When the money comes: at once, after a loan officer, and/or once the documents are approved. */
function arrivesKey(requiresReview: boolean, waiting: boolean) {
  if (waiting) return requiresReview ? 'summary.afterDocumentsReview' : 'summary.afterDocuments';
  return requiresReview ? 'summary.review' : 'summary.instant';
}

function CostSummary({
  quote,
  working,
  failed,
  onRetry,
  requiresReview,
  waiting,
  hasAmount,
  color,
}: Readonly<{
  quote: Quote | undefined;
  working: boolean;
  failed: string | null;
  onRetry: () => void;
  requiresReview: boolean;
  /** Documents are still being checked. */
  waiting: boolean;
  hasAmount: boolean;
  color: string;
}>) {
  const t = useTranslations('lending.app.apply');
  const tr = useTranslations('lending.app.repay');
  const money = useMoney();
  const date = useBorrowerDate();
  const penalties = usePenaltyText();

  if (!quote) {
    return (
      <div className={cn(card, 'p-5 text-[13px] text-stone-500')} aria-live="polite">
        {failed ? (
          <span className="flex items-center justify-between gap-3 text-red-700">
            {failed}
            <button type="button" className={btn.soft} onClick={onRetry}>
              {tr('tryAgain')}
            </button>
          </span>
        ) : working || hasAmount ? (
          <span className="flex items-center gap-2">
            <RefreshCw className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            {t('summary.updating')}
          </span>
        ) : (
          t('summary.enterAmount')
        )}
      </div>
    );
  }

  const late = penalties(quote.penaltyRules, quote.principal);
  const last = quote.schedule.at(-1)?.dueDate ?? quote.maturityDate;
  return (
    <div className={cn('space-y-4 transition-opacity', working && 'opacity-60')} aria-live="polite">
      <section className={cn(card, 'p-5')}>
        <h2 className="text-[15px] font-semibold text-stone-900">{t('summary.cost')}</h2>
        <dl className="mt-2.5 space-y-2">
          <Row label={t('summary.get')} value={money(quote.principal, quote.currency)} />
          <Row label={t('summary.fee')} value={money(quote.fee + quote.taxOnFee, quote.currency)} />
          <Row
            label={t('summary.interest')}
            value={money(quote.interest + quote.taxOnInterest, quote.currency)}
          />
          <Row label={t('summary.arrives')} value={t(arrivesKey(requiresReview, waiting))} />
        </dl>
        <p className="mt-3 rounded-2xl bg-amber-50 px-3 py-2.5 text-[13px] leading-snug text-amber-900">
          {late ? (
            <>
              <span className="font-semibold">{t('summary.late')}</span> {late}.{' '}
              {t('summary.lateTax')}
            </>
          ) : (
            t('summary.lateNone')
          )}
        </p>
      </section>

      <section className="rounded-3xl p-5" style={{ backgroundColor: tintOf(color, 0.15) }}>
        <p className="text-[13px] font-medium text-stone-700">{t('summary.repay')}</p>
        <Money
          amount={quote.totalRepayable}
          currency={quote.currency}
          className="block text-[30px] leading-tight font-extrabold text-stone-900"
        />
        <p className="text-[13px] text-stone-700">
          {quote.schedule.length > 1
            ? t('summary.installments', { count: quote.schedule.length, date: date(last) })
            : t('summary.single', { date: date(last) })}
        </p>
        {quote.schedule.length > 1 ? (
          <ol
            className="mt-3 space-y-1 border-t border-stone-900/10 pt-3 text-[13px] text-stone-700"
            aria-label={t('summary.dates')}
          >
            {quote.schedule.map((s) => (
              <li key={s.number} className="flex justify-between gap-2">
                <span>{date(s.dueDate)}</span>
                <span className="tabular-nums">{money(s.amount, quote.currency)}</span>
              </li>
            ))}
          </ol>
        ) : null}
        {quote.schedule.length > 1 ? (
          <p className="mt-2 text-xs text-stone-600">{t('summary.onSchedule')}</p>
        ) : null}
      </section>
    </div>
  );
}

/**
 * The account the money goes to (the borrower's choice), as gebeya-new shows
 * it, with the way to choose another; without one, the way to choose, or to
 * load the borrower's accounts from the bank when there are none.
 */
function AccountCard({
  chosen,
  hasAccounts,
  onChange,
  onLoad,
  loading,
}: Readonly<{
  chosen: Eligibility['accounts'][number] | null;
  hasAccounts: boolean;
  onChange: () => void;
  onLoad: () => Promise<void>;
  loading: boolean;
}>) {
  const t = useTranslations('lending.app.apply');
  const ta = useTranslations('lending.app.accounts');
  if (!chosen) {
    return (
      <Notice
        tone="blue"
        icon={<Landmark />}
        title={t('account')}
        action={
          hasAccounts ? (
            <button type="button" className={cn(btn.soft, 'h-9 bg-white')} onClick={onChange}>
              {ta('choose')}
            </button>
          ) : (
            <button
              type="button"
              className={cn(btn.soft, 'h-9 bg-white')}
              disabled={loading}
              onClick={() => void onLoad()}
            >
              <RefreshCw
                className={loading ? 'animate-spin motion-reduce:animate-none' : undefined}
                aria-hidden
              />
              {t('refreshAccounts')}
            </button>
          )
        }
      >
        {hasAccounts ? t('missing.account') : t('noAccounts')}
      </Notice>
    );
  }
  return (
    <section className={cn(card, 'flex items-center gap-3 p-3.5')}>
      <ToneIcon tone="green">
        <Landmark />
      </ToneIcon>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-stone-500">{t('account')}</p>
        <p className="truncate text-[15px] font-semibold text-stone-900">
          {chosen.accountName ?? lastFour(chosen.accountNumber)}
        </p>
        <p className="font-mono text-xs tracking-wide text-stone-500">
          {lastFour(chosen.accountNumber)}
        </p>
      </div>
      <button type="button" className={btn.link} onClick={onChange}>
        {t('change')}
      </button>
    </section>
  );
}

/** The lender's terms, read in a sheet and agreed to there. */
function TermsSheet({
  open,
  onOpenChange,
  content,
  lender,
  accepted,
  color,
  onAgree,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  content: string;
  lender: string | null;
  accepted: boolean;
  color: string;
  onAgree: () => void;
}>) {
  const t = useTranslations('lending.app.apply');
  const [checked, setChecked] = useState(accepted);
  useEffect(() => {
    if (open) setChecked(accepted);
  }, [open, accepted]);
  return (
    <MiniSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('terms')}
      description={lender ? t('termsOf', { lender }) : t('termsHelp')}
      footer={
        <div className="space-y-3">
          <label htmlFor="accept-terms" className="flex items-start gap-3 text-sm text-stone-800">
            <Checkbox
              id="accept-terms"
              checked={checked}
              onCheckedChange={(on) => setChecked(on === true)}
              className="mt-0.5 size-5 rounded-md"
            />
            {t('accept')}
          </label>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={btn.outline} onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </button>
            <button
              type="button"
              className={btn.primary}
              disabled={!checked}
              style={checked ? fillOf(color) : undefined}
              onClick={onAgree}
            >
              {t('agree')}
            </button>
          </div>
        </div>
      }
    >
      <div className="rounded-2xl bg-stone-50 p-4 text-sm leading-relaxed whitespace-pre-wrap text-stone-700">
        {content}
      </div>
    </MiniSheet>
  );
}

function ConfirmRows({
  quote,
  account,
  requiresReview,
  waiting,
}: Readonly<{ quote: Quote; account: string; requiresReview: boolean; waiting: boolean }>) {
  const t = useTranslations('lending.app.apply');
  const money = useMoney();
  const date = useBorrowerDate();
  const last = quote.schedule.at(-1)?.dueDate ?? quote.maturityDate;
  return (
    <dl className="space-y-2.5 rounded-2xl bg-stone-50 p-4">
      <Row label={t('summary.get')} value={money(quote.principal, quote.currency)} />
      <Row strong label={t('summary.repay')} value={money(quote.totalRepayable, quote.currency)} />
      <Row
        label={t('summary.dates')}
        value={
          quote.schedule.length > 1
            ? t('summary.installments', { count: quote.schedule.length, date: date(last) })
            : t('summary.single', { date: date(last) })
        }
      />
      <Row label={t('confirm.account')} value={lastFour(account)} />
      <Row label={t('summary.arrives')} value={t(arrivesKey(requiresReview, waiting))} />
    </dl>
  );
}

/** What became of the application, as gebeya-new's success screen (a check that draws itself). */
function Outcome({
  result,
  amount,
  product,
  color,
}: Readonly<{ result: Submitted; amount: string; product: string | null; color: string }>) {
  const t = useTranslations('lending.app.apply');
  const money = useMoney();
  const heading = useRef<HTMLHeadingElement>(null);
  // A payout the bank did not confirm: the loan stands while the bank checks the money arrived.
  const outcome = result.disbursement === 'UNCONFIRMED' ? 'UNCONFIRMED' : result.status;
  const good = outcome === 'DISBURSED' || outcome === 'APPROVED';
  const failed = outcome === 'FAILED';
  // The page content was replaced: move focus to the news.
  useEffect(() => heading.current?.focus(), []);
  return (
    <>
      <MiniHeader title={product ?? t('title')} />
      <MiniMain>
        <div role="status" className="mini-rise flex flex-col items-center pt-6 text-center">
          {good ? (
            <SuccessMark />
          ) : (
            <ToneIcon tone={failed ? 'red' : 'amber'} className="size-16 [&_svg]:size-8">
              {failed ? <XCircle /> : <Clock />}
            </ToneIcon>
          )}
          <h2
            ref={heading}
            tabIndex={-1}
            className="mt-4 text-2xl font-extrabold tracking-tight text-stone-900 outline-none"
          >
            {t(`outcome.${outcome}.title`)}
          </h2>
          <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-stone-600">
            {t(`outcome.${outcome}.body`, {
              amount: money(Math.round(Number(amount) * 100)),
            })}
          </p>
          <p className="mt-3 font-mono text-xs text-stone-500">{result.applicationNo}</p>
        </div>
      </MiniMain>
      <ActionBar spacer="h-36">
        <div className="grid gap-2">
          {result.loanId ? (
            <Link
              href={`/loans/${result.loanId}`}
              className={cn(btn.primary, 'w-full')}
              style={fillOf(color)}
            >
              {t('viewLoan')}
            </Link>
          ) : (
            <Link
              href={`/applications/${result.applicationId}`}
              className={cn(btn.primary, 'w-full')}
              style={fillOf(color)}
            >
              {t('viewApplication')}
            </Link>
          )}
          <Link href="/home" className={cn(btn.ghost, 'w-full')}>
            {t('home')}
          </Link>
        </div>
      </ActionBar>
    </>
  );
}

function ApplySkeleton() {
  return (
    <MiniMain busy>
      <Skeleton className="h-44 rounded-3xl" />
      <Skeleton className="h-40 rounded-3xl" />
      <Skeleton className="h-28 rounded-3xl" />
      <Skeleton className="h-20 rounded-3xl" />
    </MiniMain>
  );
}
