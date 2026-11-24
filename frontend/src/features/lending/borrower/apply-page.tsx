'use client';

import { ArrowLeft, CheckCircle2, Clock, RefreshCw, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { formatDate } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Checkbox, RadioGroup, RadioGroupItem } from '@/shared/ui/choice';
import { Alert, Skeleton } from '@/shared/ui/feedback';
import { Input, Label } from '@/shared/ui/input';
import { toast } from '@/shared/ui/toaster';
import { QueryError } from '../components/shared/query-error';
import { minorToInput, useMoney } from '../hooks/use-money';
import { DocumentList } from './document-list';
import { useApply, useEligibility, useQuote, useRefreshAccounts } from './use-borrower-app';

type Submitted = ApiSchemas['LendingApplicationSubmitted'];
type Quote = ApiSchemas['LendingQuote'];

/**
 * Applying for one product: whether the borrower qualifies and for how much,
 * the documents it needs, the amount (with what it will cost), the account
 * the money goes to and the lender's terms. Then the outcome: paid out, or
 * waiting for a loan officer.
 */
export function ApplyPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.app.apply');
  const te = useTranslations('errors');
  const money = useMoney();
  const eligibility = useEligibility(id);
  const quote = useQuote();
  const apply = useApply();
  const refresh = useRefreshAccounts();
  const [amount, setAmount] = useState('');
  const [account, setAccount] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [result, setResult] = useState<Submitted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const e = eligibility.data;

  useEffect(() => {
    if (!e) return;
    setAmount((current) => current || minorToInput(e.maxAmount));
    setAccount((current) => current || (e.accounts[0]?.accountNumber ?? ''));
    setAccepted((current) => current || Boolean(e.terms?.alreadyAccepted));
  }, [e]);

  if (result) return <Outcome result={result} amount={amount} />;
  if (eligibility.isPending) return <Skeleton className="h-96 w-full" />;
  if (eligibility.error || !e)
    return <QueryError error={eligibility.error} onRetry={() => eligibility.refetch()} />;

  const value = Number(amount);
  const inRange =
    Number.isFinite(value) && value * 100 >= e.minAmount && value * 100 <= e.maxAmount;
  const outstanding = e.documents.filter((d) => !d.satisfied);
  const canApply = e.eligible && e.documentsReady && inRange && !!account && (!e.terms || accepted);
  const shownQuote = quote.data?.data as Quote | undefined;

  return (
    <div className="space-y-4">
      <Link href="/home" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="size-4" aria-hidden /> {t('back')}
      </Link>

      {e.eligible ? (
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">{t('youCanBorrow')}</p>
          <p className="text-2xl font-bold tabular">
            {money(e.minAmount)} – {money(e.maxAmount)}
          </p>
        </Card>
      ) : (
        <Alert tone="warning" title={t('notEligible')}>
          {e.reason}
        </Alert>
      )}

      {e.eligible && e.documents.length ? (
        <section className="space-y-2">
          <h2 className="font-bold">{t('documents')}</h2>
          <p className="text-xs text-muted-foreground">
            {e.documentsReady ? t('documentsReady') : t('documentsHelp')}
          </p>
          <DocumentList items={e.documentsReady ? e.documents : outstanding} />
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
              value={amount}
              onChange={(ev) => setAmount(ev.target.value)}
              aria-invalid={!inRange}
            />
            {!inRange ? (
              <p className="text-xs text-danger">
                {t('outOfRange', { min: money(e.minAmount), max: money(e.maxAmount) })}
              </p>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={!inRange}
              loading={quote.isPending}
              onClick={async () => {
                try {
                  await quote.mutateAsync({ productId: id, amount });
                } catch (err) {
                  toast.error(describeError(err, te).message);
                }
              }}
            >
              {t('seeCost')}
            </Button>
            {shownQuote ? <QuoteSummary quote={shownQuote} /> : null}
          </section>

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
                      <span className="block font-mono font-semibold">{a.accountNumber}</span>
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
              <h2 className="font-bold">{t('terms', { version: e.terms.version })}</h2>
              <p className="max-h-48 overflow-auto rounded-control border border-border bg-surface p-3 text-xs whitespace-pre-wrap text-muted-foreground">
                {e.terms.content}
              </p>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={accepted} onCheckedChange={(on) => setAccepted(on === true)} />
                {t('accept')}
              </label>
            </section>
          ) : null}

          {!e.documentsReady ? <Alert tone="info">{t('applyAfterDocuments')}</Alert> : null}
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Button
            className="w-full"
            size="lg"
            disabled={!canApply}
            loading={apply.isPending}
            onClick={async () => {
              setError(null);
              try {
                const res = await apply.mutateAsync({
                  productId: id,
                  amount,
                  accountNumber: account,
                  acceptedTermsId: e.terms?.id ?? null,
                });
                setResult(res.data as Submitted);
              } catch (err) {
                setError(describeError(err, te).message);
              }
            }}
          >
            {t('apply')}
          </Button>
        </>
      ) : null}
    </div>
  );
}

function QuoteSummary({ quote }: Readonly<{ quote: Quote }>) {
  const t = useTranslations('lending.app.apply');
  const locale = useLocale();
  const money = useMoney();
  const rows: Array<[string, number]> = [
    [t('quote.fee'), quote.fee + quote.taxOnFee],
    [t('quote.interest'), quote.interest + quote.taxOnInterest],
    [t('quote.total'), quote.totalRepayable],
  ];
  return (
    <Card className="space-y-1.5 p-3 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between">
          <span className="text-muted-foreground">{label}</span>
          <span className="tabular">{money(value * 100, quote.currency)}</span>
        </div>
      ))}
      <p className="pt-1 text-xs text-muted-foreground">
        {quote.schedule.length === 1
          ? t('quote.single', { date: formatDate(quote.maturityDate, locale) })
          : t('quote.installments', {
              count: quote.schedule.length,
              date: formatDate(quote.maturityDate, locale),
            })}
      </p>
    </Card>
  );
}

function Outcome({ result, amount }: Readonly<{ result: Submitted; amount: string }>) {
  const t = useTranslations('lending.app.apply');
  const money = useMoney();
  const done = result.status === 'DISBURSED';
  const failed = result.status === 'FAILED';
  const Icon = done ? CheckCircle2 : failed ? XCircle : Clock;
  return (
    <Card className="space-y-3 p-6 text-center">
      <Icon
        className={`mx-auto size-12 ${done ? 'text-success' : failed ? 'text-danger' : 'text-warning'}`}
        aria-hidden
      />
      <h2 className="text-lg font-bold">{t(`outcome.${result.status}.title`)}</h2>
      <p className="text-sm text-muted-foreground">
        {t(`outcome.${result.status}.body`, { amount: money(Number(amount) * 100) })}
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
