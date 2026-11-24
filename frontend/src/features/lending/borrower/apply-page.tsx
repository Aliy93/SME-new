'use client';

import { ArrowLeft, CheckCircle2, Clock, RefreshCw, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Checkbox, RadioGroup, RadioGroupItem } from '@/shared/ui/choice';
import { Alert, Skeleton } from '@/shared/ui/feedback';
import { Input, Label } from '@/shared/ui/input';
import { ConfirmDialog } from '@/shared/ui/overlay';
import { toast } from '@/shared/ui/toaster';
import { QueryError } from '../components/shared/query-error';
import { useMoney } from '../hooks/use-money';
import {
  cleanAmount,
  lastFour,
  parseAmount,
  useBorrowerDate,
  usePenaltyText,
  useReason,
} from './borrower-format';
import { DocumentList } from './document-list';
import { useApply, useEligibility, useQuote, useRefreshAccounts } from './use-borrower-app';

type Submitted = ApiSchemas['LendingApplicationSubmitted'];
type Quote = ApiSchemas['LendingQuote'];
type Eligibility = ApiSchemas['LendingBorrowerEligibility'];

/** Round amounts people pick from (in currency units). */
const ROUND_AMOUNTS = [500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000];

/** Up to three round amounts inside the range, below its maximum (which gets its own pick). */
export function quickPicks(minMinor: number, maxMinor: number): number[] {
  const inside = ROUND_AMOUNTS.filter((a) => a * 100 >= minMinor && a * 100 < maxMinor);
  return inside.slice(-3);
}

function inRange(text: string, e: Pick<Eligibility, 'minAmount' | 'maxAmount'>): boolean {
  const value = parseAmount(text);
  if (!Number.isFinite(value)) return false;
  const minor = Math.round(value * 100);
  return minor >= e.minAmount && minor <= e.maxAmount;
}

/**
 * Applying for one product: whether the borrower qualifies and for how much,
 * the documents it needs, the amount with what it will cost (worked out as
 * they type, dates and late charges included), the account the money goes to
 * and the lender's terms; then a confirmation, and the outcome.
 */
export function ApplyPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.app.apply');
  const te = useTranslations('errors');
  const router = useRouter();
  const money = useMoney();
  const reason = useReason();
  const eligibility = useEligibility(id);
  const quote = useQuote();
  const apply = useApply();
  const refresh = useRefreshAccounts();
  const [amount, setAmount] = useState('');
  const [settled, setSettled] = useState('');
  const [account, setAccount] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<Submitted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const e = eligibility.data;
  const { mutate: requestQuote, reset: resetQuote } = quote;

  useEffect(() => {
    if (!e) return;
    setAccount((current) => current || (e.accounts[0]?.accountNumber ?? ''));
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

  if (result) return <Outcome result={result} amount={cleanAmount(amount)} />;
  if (eligibility.isPending) return <ApplySkeleton />;
  if (eligibility.error || !e)
    return <QueryError error={eligibility.error} onRetry={() => eligibility.refetch()} />;

  const clean = cleanAmount(amount);
  const valid = inRange(clean, e);
  // Only a quote worked out for the amount in the field is ever shown.
  const shownQuote =
    quote.variables?.amount === clean && quote.data ? (quote.data.data as Quote) : undefined;
  const missing = !e.documentsReady
    ? t('missing.documents')
    : !valid
      ? t('missing.amount')
      : !account
        ? t('missing.account')
        : !shownQuote
          ? t('missing.quote')
          : e.terms && !accepted
            ? t('missing.terms')
            : null;
  const canApply = e.eligible && !missing;
  const picks = quickPicks(e.minAmount, e.maxAmount);
  const goBack = () => (window.history.length > 1 ? router.back() : router.push('/home'));

  const submit = async () => {
    setError(null);
    try {
      const res = await apply.mutateAsync({
        productId: id,
        amount: clean,
        accountNumber: account,
        acceptedTermsId: e.terms?.id ?? null,
      });
      setConfirming(false);
      setResult(res.data as Submitted);
    } catch (err) {
      setConfirming(false);
      setError(describeError(err, te).message);
    }
  };

  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={goBack}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden /> {e.product?.name ?? t('back')}
      </button>

      {e.eligible ? null : (
        <Alert tone="warning" title={t('notEligible')}>
          {reason(e.reasonCode, e.reasonParams, e.reason)}
        </Alert>
      )}

      {e.eligible && e.documents.length ? (
        <section className="space-y-2">
          <h2 className="font-bold">{t('documents')}</h2>
          <p className="text-xs text-muted-foreground">
            {e.documentsReady ? t('documentsReady') : t('documentsHelp')}
          </p>
          <DocumentList
            items={e.documentsReady ? e.documents : e.documents.filter((d) => !d.satisfied)}
          />
        </section>
      ) : null}

      {e.eligible ? (
        <>
          <section className="space-y-2">
            <Label htmlFor="apply-amount" className="font-bold">
              {t('amount')}
            </Label>
            <Input
              id="apply-amount"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              onChange={(ev) => setAmount(ev.target.value)}
              aria-invalid={amount !== '' && !valid}
              aria-describedby="apply-amount-help"
            />
            <div className="flex flex-wrap gap-2">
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
            <p
              id="apply-amount-help"
              className={cn(
                'text-xs',
                amount !== '' && !valid ? 'text-danger' : 'text-muted-foreground',
              )}
            >
              {amount !== '' && !valid
                ? t('outOfRange', { min: money(e.minAmount), max: money(e.maxAmount) })
                : t('range', { min: money(e.minAmount), max: money(e.maxAmount) })}
            </p>
          </section>

          <CostSummary
            quote={shownQuote}
            working={valid && quote.isPending}
            failed={valid && quote.isError ? describeError(quote.error, te).message : null}
            onRetry={() => requestQuote({ productId: id, amount: clean })}
            requiresReview={e.product?.requiresReview ?? false}
            hasAmount={valid}
          />

          <section className="space-y-2">
            <h2 className="font-bold">{t('account')}</h2>
            {e.accounts.length === 0 ? (
              <Alert tone="info">{t('noAccounts')}</Alert>
            ) : (
              <RadioGroup value={account} onValueChange={setAccount}>
                {e.accounts.map((a) => (
                  <label
                    key={a.accountNumber}
                    className="flex items-center gap-3 rounded-control border border-border bg-surface p-3"
                  >
                    <RadioGroupItem value={a.accountNumber} />
                    <span>
                      <span className="block font-semibold">{lastFour(a.accountNumber)}</span>
                      <span className="block text-xs text-muted-foreground">{a.accountName}</span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            )}
            <Button
              size="sm"
              variant="ghost"
              loading={refresh.isPending}
              onClick={async () => {
                try {
                  await refresh.mutateAsync();
                  await eligibility.refetch();
                } catch (err) {
                  toast.error(describeError(err, te).message);
                }
              }}
            >
              <RefreshCw aria-hidden />
              {t('refreshAccounts')}
            </Button>
          </section>

          {e.terms ? (
            <section className="space-y-2">
              <h2 className="font-bold">{t('terms')}</h2>
              <p className="max-h-48 overflow-auto rounded-control border border-border bg-surface p-3 text-xs whitespace-pre-wrap text-muted-foreground">
                {e.terms.content}
              </p>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={accepted} onCheckedChange={(on) => setAccepted(on === true)} />
                {t('accept')}
              </label>
            </section>
          ) : null}

          {error ? <Alert tone="danger">{error}</Alert> : null}
          {missing ? (
            <p role="status" className="text-sm font-medium text-warning">
              {missing}
            </p>
          ) : null}
          <Button
            className="w-full"
            size="lg"
            disabled={!canApply}
            onClick={() => setConfirming(true)}
          >
            {t('reviewApply')}
          </Button>

          {shownQuote ? (
            <ConfirmDialog
              open={confirming}
              onOpenChange={setConfirming}
              title={t('confirm.title')}
              description={t('confirm.description')}
              confirmLabel={t('confirm.submit')}
              cancelLabel={t('confirm.change')}
              loading={apply.isPending}
              onConfirm={submit}
            >
              <ConfirmRows
                quote={shownQuote}
                account={account}
                requiresReview={e.product?.requiresReview ?? false}
              />
            </ConfirmDialog>
          ) : null}
        </>
      ) : null}
    </div>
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
        'rounded-pill border px-3 py-1 text-xs tabular',
        on ? 'border-primary bg-primary-soft font-semibold' : 'border-border bg-surface',
      )}
    >
      {children}
    </button>
  );
}

/**
 * What the loan costs, always on screen and kept to the amount in the field:
 * what they get, what they repay and by when, the fee and interest, when the
 * money arrives, and what paying late adds.
 */
function CostSummary({
  quote,
  working,
  failed,
  onRetry,
  requiresReview,
  hasAmount,
}: Readonly<{
  quote: Quote | undefined;
  working: boolean;
  failed: string | null;
  onRetry: () => void;
  requiresReview: boolean;
  hasAmount: boolean;
}>) {
  const t = useTranslations('lending.app.apply');
  const tr = useTranslations('lending.app.repay');
  const money = useMoney();
  const date = useBorrowerDate();
  const penalties = usePenaltyText();
  const cents = (value: number) => Math.round(value * 100);

  if (!quote) {
    return (
      <Card className="p-4 text-sm text-muted-foreground" aria-live="polite">
        {failed ? (
          <span className="flex items-center justify-between gap-2 text-danger">
            {failed}
            <Button size="sm" variant="outline" onClick={onRetry}>
              {tr('tryAgain')}
            </Button>
          </span>
        ) : working || hasAmount ? (
          t('summary.updating')
        ) : (
          t('summary.enterAmount')
        )}
      </Card>
    );
  }

  const late = penalties(quote.penaltyRules, cents(quote.principal));
  const last = quote.schedule.at(-1)?.dueDate ?? quote.maturityDate;
  return (
    <Card className={cn('space-y-2 p-4 text-sm', working && 'opacity-60')} aria-live="polite">
      <div className="flex justify-between gap-2">
        <span>{t('summary.get')}</span>
        <span className="font-semibold tabular">
          {money(cents(quote.principal), quote.currency)}
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <span>{t('summary.repay')}</span>
        <span className="text-xl font-bold tabular">
          {money(cents(quote.totalRepayable), quote.currency)}
        </span>
      </div>
      <p className="text-xs">
        {quote.schedule.length > 1
          ? t('summary.installments', { count: quote.schedule.length, date: date(last) })
          : t('summary.single', { date: date(last) })}
      </p>
      {quote.schedule.length > 1 ? (
        <ul className="space-y-0.5 text-xs text-muted-foreground" aria-label={t('summary.dates')}>
          {quote.schedule.map((s) => (
            <li key={s.number} className="flex justify-between gap-2">
              <span>{date(s.dueDate)}</span>
              <span className="tabular">{money(cents(s.principal), quote.currency)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <hr className="border-border" />
      <div className="flex justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{t('summary.fee')}</span>
        <span className="tabular">{money(cents(quote.fee + quote.taxOnFee), quote.currency)}</span>
      </div>
      <div className="flex justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{t('summary.interest')}</span>
        <span className="tabular">
          {money(cents(quote.interest + quote.taxOnInterest), quote.currency)}
        </span>
      </div>
      <div className="flex justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{t('summary.arrives')}</span>
        <span>{requiresReview ? t('summary.review') : t('summary.instant')}</span>
      </div>
      <p className="rounded-control bg-warning-soft px-2.5 py-2 text-xs">
        {late ? (
          <>
            <span className="font-semibold">{t('summary.late')}</span> {late}.{' '}
            {t('summary.lateTax')}
          </>
        ) : (
          t('summary.lateNone')
        )}
      </p>
    </Card>
  );
}

function ConfirmRows({
  quote,
  account,
  requiresReview,
}: Readonly<{ quote: Quote; account: string; requiresReview: boolean }>) {
  const t = useTranslations('lending.app.apply');
  const money = useMoney();
  const date = useBorrowerDate();
  const cents = (value: number) => Math.round(value * 100);
  const last = quote.schedule.at(-1)?.dueDate ?? quote.maturityDate;
  const rows: Array<[string, string]> = [
    [t('summary.get'), money(cents(quote.principal), quote.currency)],
    [t('summary.repay'), money(cents(quote.totalRepayable), quote.currency)],
    [
      t('summary.dates'),
      quote.schedule.length > 1
        ? t('summary.installments', { count: quote.schedule.length, date: date(last) })
        : t('summary.single', { date: date(last) }),
    ],
    [t('confirm.account'), lastFour(account)],
    [t('summary.arrives'), requiresReview ? t('summary.review') : t('summary.instant')],
  ];
  return (
    <dl className="space-y-1.5 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-end font-medium tabular">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Outcome({ result, amount }: Readonly<{ result: Submitted; amount: string }>) {
  const t = useTranslations('lending.app.apply');
  const money = useMoney();
  const heading = useRef<HTMLHeadingElement>(null);
  const done = result.status === 'DISBURSED';
  const failed = result.status === 'FAILED';
  const Icon = done ? CheckCircle2 : failed ? XCircle : Clock;
  // The page content was replaced: move focus to the news.
  useEffect(() => heading.current?.focus(), []);
  return (
    <Card className="space-y-3 p-6 text-center" role="status">
      <Icon
        className={`mx-auto size-12 ${done ? 'text-success' : failed ? 'text-danger' : 'text-warning'}`}
        aria-hidden
      />
      <h2 ref={heading} tabIndex={-1} className="text-lg font-bold outline-none">
        {t(`outcome.${result.status}.title`)}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t(`outcome.${result.status}.body`, { amount: money(Math.round(Number(amount) * 100)) })}
      </p>
      <p className="font-mono text-xs text-muted-foreground">{result.applicationNo}</p>
      <div className="flex justify-center gap-2">
        {result.loanId ? (
          <Button asChild>
            <Link href={`/loans/${result.loanId}`}>{t('viewLoan')}</Link>
          </Button>
        ) : (
          <Button asChild variant="outline">
            <Link href={`/applications/${result.applicationId}`}>{t('viewApplication')}</Link>
          </Button>
        )}
        <Button asChild variant="ghost">
          <Link href="/home">{t('home')}</Link>
        </Button>
      </div>
    </Card>
  );
}

function ApplySkeleton() {
  return (
    <div className="space-y-4" aria-busy>
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-40 w-full rounded-surface" />
      <Skeleton className="h-16 w-full rounded-surface" />
      <Skeleton className="h-11 w-full" />
    </div>
  );
}
