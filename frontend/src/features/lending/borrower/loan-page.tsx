'use client';

import { ArrowLeft, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { formatDate } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Alert, Skeleton } from '@/shared/ui/feedback';
import { Input, Label } from '@/shared/ui/input';
import { LendingStatus } from '../components/shared/lending-status';
import { QueryError } from '../components/shared/query-error';
import { minorToInput, useMoney } from '../hooks/use-money';
import { requestWalletApproval } from './superapp-bridge';
import { useBorrowerLoan, usePaymentStatus, useRepay } from './use-borrower-app';

type Loan = ApiSchemas['LendingBorrowerLoan'];
type Started = ApiSchemas['LendingRepaymentStarted'];

/** One loan: what is owed, the schedule, past payments, and paying from the wallet. */
export function BorrowerLoanPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.app.loans');
  const locale = useLocale();
  const money = useMoney();
  const detail = useBorrowerLoan(id);
  if (detail.isPending) return <Skeleton className="h-96 w-full" />;
  if (detail.error || !detail.data)
    return <QueryError error={detail.error} onRetry={() => detail.refetch()} />;
  const { loan, repayments } = detail.data;

  return (
    <div className="space-y-4">
      <Link href="/loans" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="size-4" aria-hidden /> {t('back')}
      </Link>
      <Card className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="font-semibold">{loan.productName}</p>
            <p className="text-xs text-muted-foreground">
              {loan.providerName} · <span className="font-mono">{loan.loanNumber}</span>
            </p>
          </div>
          <LendingStatus status={loan.status} />
        </div>
        <p className="mt-4 text-xs text-muted-foreground">{t('owedToday')}</p>
        <p className="text-3xl font-bold tabular">{money(loan.outstanding.total, loan.currency)}</p>
        {loan.daysPastDue > 0 ? (
          <p className="mt-1 text-sm font-semibold text-danger">
            {t('overdue', { days: loan.daysPastDue })}
          </p>
        ) : null}
        <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
          {(
            [
              ['principal', loan.outstanding.principal],
              ['interest', loan.outstanding.interest],
              ['fees', loan.outstanding.fee],
              ['penalties', loan.outstanding.penalty],
              ['tax', loan.outstanding.tax],
              ['borrowed', loan.principal],
            ] as const
          ).map(([key, value]) => (
            <div key={key} className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{t(`parts.${key}`)}</dt>
              <dd className="tabular">{money(value)}</dd>
            </div>
          ))}
        </dl>
        {loan.credit > 0 ? (
          <p className="mt-2 text-xs text-success">{t('credit', { amount: money(loan.credit) })}</p>
        ) : null}
      </Card>

      {loan.status === 'ACTIVE' ? <RepayPanel loan={loan} /> : null}

      {loan.installments.length ? (
        <section className="space-y-2">
          <h2 className="font-bold">{t('schedule')}</h2>
          <ul className="divide-y divide-border rounded-surface border border-border bg-surface text-sm">
            {loan.installments.map((i) => (
              <li key={i.number} className="flex items-center justify-between gap-2 px-3 py-2">
                <span>
                  {formatDate(i.dueDate, locale)}
                  <span className="block text-xs text-muted-foreground">
                    {money(i.principalDue - i.principalPaid)}
                  </span>
                </span>
                <LendingStatus status={i.status} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {repayments.length ? (
        <section className="space-y-2">
          <h2 className="font-bold">{t('payments')}</h2>
          <ul className="divide-y divide-border rounded-surface border border-border bg-surface text-sm">
            {repayments.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span>
                  {formatDate(r.valueDate, locale)}
                  <span className="block font-mono text-xs text-muted-foreground">
                    {r.receiptNo}
                  </span>
                </span>
                <span className="text-end">
                  <span className="block font-semibold tabular">{money(r.amount)}</span>
                  {r.status !== 'POSTED' ? <LendingStatus status={r.status} /> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/**
 * Repaying from the wallet: the backend asks the gateway for a payment, the
 * super app raises the customer's PIN prompt with the token, and the page
 * watches the payment until the gateway's callback settles it.
 */
function RepayPanel({ loan }: Readonly<{ loan: Loan }>) {
  const t = useTranslations('lending.app.repay');
  const te = useTranslations('errors');
  const money = useMoney();
  const repay = useRepay();
  const [amount, setAmount] = useState(
    minorToInput(loan.amountDueNow > 0 ? loan.amountDueNow : loan.outstanding.total),
  );
  const [started, setStarted] = useState<Started | null>(null);
  const [handoffFailed, setHandoffFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = usePaymentStatus(
    started && started.status === 'PENDING' ? started.transactionId : null,
  );
  const state = started?.status === 'COMPLETED' ? 'COMPLETED' : status.data?.status;

  useEffect(() => {
    if (started?.status === 'PENDING' && started.paymentToken) {
      setHandoffFailed(!requestWalletApproval(started.paymentToken).delivered);
    }
  }, [started]);

  const value = Number(amount);
  const valid = Number.isFinite(value) && value >= 1 && value * 100 <= loan.outstanding.total;

  if (state === 'COMPLETED') {
    return (
      <Alert tone="success" title={t('done')}>
        {t('doneHelp', { amount: money(value * 100) })}
      </Alert>
    );
  }
  if (state === 'FAILED' || state === 'EXPIRED') {
    return (
      <Alert
        tone="danger"
        title={t('failed')}
        action={
          <Button size="sm" variant="outline" onClick={() => setStarted(null)}>
            {t('tryAgain')}
          </Button>
        }
      >
        {t('failedHelp')}
      </Alert>
    );
  }
  if (started) {
    return (
      <Card className="space-y-2 p-4 text-sm">
        <p className="flex items-center gap-2 font-semibold">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {t('waiting')}
        </p>
        <p className="text-muted-foreground">
          {handoffFailed ? t('openWallet') : t('approveInWallet')}
        </p>
      </Card>
    );
  }

  return (
    <Card className="space-y-3 p-4">
      <h2 className="font-bold">{t('title')}</h2>
      <div className="flex flex-wrap gap-2">
        {loan.amountDueNow > 0 ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAmount(minorToInput(loan.amountDueNow))}
          >
            {t('dueNow', { amount: money(loan.amountDueNow) })}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          onClick={() => setAmount(minorToInput(loan.outstanding.total))}
        >
          {t('everything', { amount: money(loan.outstanding.total) })}
        </Button>
      </div>
      <div className="space-y-1">
        <Label htmlFor="repay-amount">{t('amount')}</Label>
        <Input
          id="repay-amount"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-invalid={!valid}
        />
        {!valid ? (
          <p className="text-xs text-danger">
            {t('invalid', { max: money(loan.outstanding.total) })}
          </p>
        ) : null}
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Button
        className="w-full"
        disabled={!valid}
        loading={repay.isPending}
        onClick={async () => {
          setError(null);
          try {
            const res = await repay.mutateAsync({ loanId: loan.id, amount });
            setStarted(res.data as Started);
          } catch (e) {
            setError(describeError(e, te).message);
          }
        }}
      >
        <CheckCircle2 aria-hidden />
        {t('pay')}
      </Button>
      <p className="text-center text-[11px] text-muted-foreground">{t('order')}</p>
      {status.data?.status === 'FAILED' ? <XCircle className="hidden" aria-hidden /> : null}
    </Card>
  );
}
