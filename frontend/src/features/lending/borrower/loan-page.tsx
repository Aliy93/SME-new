'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, ChevronRight, Circle, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useState } from 'react';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Alert, Skeleton } from '@/shared/ui/feedback';
import { Input, Label } from '@/shared/ui/input';
import { Dialog, DialogContent } from '@/shared/ui/overlay';
import { QueryError } from '../components/shared/query-error';
import { lendingKeys } from '../hooks/lending-api';
import { minorToInput, useMoney } from '../hooks/use-money';
import {
  cleanAmount,
  lastFour,
  parseAmount,
  useBorrowerDate,
  useBorrowerDateTime,
  useBorrowerTime,
} from './borrower-format';
import { BorrowerStatus } from './borrower-status';
import { requestWalletApproval } from './superapp-bridge';
import { useBorrowerLoan, usePaymentStatus, useRepay } from './use-borrower-app';

type Detail = ApiSchemas['LendingBorrowerLoanDetail'];
type Loan = Detail['loan'];
type Repayment = Detail['repayments'][number];
type PendingPayment = NonNullable<Detail['pendingPayment']>;
type Started = ApiSchemas['LendingRepaymentStarted'];

/**
 * How long the page waits for a PIN when the server gives no expiry: the
 * server's own default (PAYMENT_WINDOW_MINUTES). The server normally says when
 * the payment expires, so both always wait as long.
 */
const WAIT_MS = 2 * 60_000;

/** One loan: what is owed and what to pay next, paying from the wallet, the schedule and past payments. */
export function BorrowerLoanPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.app.loans');
  const date = useBorrowerDate();
  const money = useMoney();
  const detail = useBorrowerLoan(id);
  const [receipt, setReceipt] = useState<Repayment | null>(null);
  if (detail.isPending) return <LoanSkeleton />;
  if (detail.error || !detail.data)
    return <QueryError error={detail.error} onRetry={() => detail.refetch()} />;
  const { loan, repayments, pendingPayment } = detail.data;
  // Every figure below is worked out by the server (overdue principal, charges and credit included).
  const next = loan.nextInstallment;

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
          <BorrowerStatus status={loan.status} />
        </div>
        <p className="mt-4 text-xs text-muted-foreground">{t('owedToday')}</p>
        <p className="text-3xl font-bold tabular">{money(loan.outstanding.total, loan.currency)}</p>
        {loan.daysPastDue > 0 ? (
          <p className="mt-1 text-sm font-semibold text-danger">
            {t('overdue', { days: loan.daysPastDue })}
          </p>
        ) : null}

        {next ? (
          <div className="mt-3 space-y-0.5 rounded-control bg-primary-soft p-3">
            <p className="text-xs text-muted-foreground">{t('nextPayment')}</p>
            <p className="text-sm">
              <span className="font-bold tabular">
                {t('payBy', { amount: money(next.amount), date: date(next.dueDate) })}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">
              {t('madeOf', {
                principal: money(next.principalDueBy),
                charges: money(next.charges),
              })}
              {loan.credit > 0 ? ` ${t('lessCredit', { credit: money(loan.credit) })}` : null}
            </p>
            {next.payToday > 0 && next.payToday < next.amount ? (
              <p className="text-xs text-success">
                {t('payToday', { amount: money(next.payToday) })}
              </p>
            ) : null}
          </div>
        ) : null}

        <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
          {(
            [
              ['principal', loan.outstanding.principal],
              ['interest', loan.outstanding.interest],
              ['fees', loan.outstanding.fee],
              ['penalties', loan.outstanding.penalty],
              ['tax', loan.outstanding.tax],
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

        <dl className="mt-3 space-y-1 border-t border-border pt-3 text-xs">
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">{t('details.borrowed')}</dt>
            <dd className="text-end">
              {loan.disbursementDate
                ? t('details.borrowedOn', {
                    amount: money(loan.principal),
                    date: date(loan.disbursementDate),
                  })
                : money(loan.principal)}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">{t('details.paidTo')}</dt>
            <dd>{t('details.account', { account: lastFour(loan.disbursementAccount) })}</dd>
          </div>
          {loan.maturityDate ? (
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">{t('details.lastDay')}</dt>
              <dd>{date(loan.maturityDate)}</dd>
            </div>
          ) : null}
        </dl>
      </Card>

      <RepayPanel loan={loan} pending={pendingPayment} updatedAt={detail.dataUpdatedAt} />

      {loan.installments.length ? (
        <section className="space-y-2">
          <h2 className="font-bold">{t('schedule')}</h2>
          <ul className="divide-y divide-border rounded-surface border border-border bg-surface text-sm">
            {loan.installments.map((i) => {
              // Each row shows its own principal; the "to be on track" total, which
              // also counts earlier unpaid rows, is shown once, in Next payment.
              const principalLeft = i.principalDue - i.principalPaid;
              const isNext = next?.number === i.number;
              return (
                <li key={i.number} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className={cn(isNext && 'font-semibold')}>
                    {date(i.dueDate)}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {i.status === 'PAID'
                        ? money(i.principalDue)
                        : t(i.status === 'OVERDUE' ? 'scheduleOverdue' : 'scheduleLater', {
                            amount: money(principalLeft),
                          })}
                    </span>
                  </span>
                  <BorrowerStatus status={i.status} />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {repayments.length ? (
        <section className="space-y-2">
          <h2 className="font-bold">{t('payments')}</h2>
          <ul className="divide-y divide-border rounded-surface border border-border bg-surface text-sm">
            {repayments.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setReceipt(r)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start hover:bg-hover"
                  aria-label={t('receipt.title', { receiptNo: r.receiptNo })}
                >
                  <span>
                    {date(r.valueDate)}
                    <span className="block font-mono text-xs text-muted-foreground">
                      {r.receiptNo}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 text-end">
                    <span>
                      <span className="block font-semibold tabular">{money(r.amount)}</span>
                      {r.status !== 'POSTED' ? <BorrowerStatus status={r.status} /> : null}
                    </span>
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <Receipt repayment={receipt} currency={loan.currency} onClose={() => setReceipt(null)} />
    </div>
  );
}

/** A payment as proof: when it arrived, from where, and exactly where the money went. */
function Receipt({
  repayment,
  currency,
  onClose,
}: Readonly<{ repayment: Repayment | null; currency: string; onClose: () => void }>) {
  const t = useTranslations('lending.app.loans');
  const money = useMoney();
  const dateTime = useBorrowerDateTime();
  const r = repayment;
  const split: Array<[string, number]> = r
    ? [
        [t('receipt.loan'), r.principal],
        [t('parts.interest'), r.interest],
        [t('parts.fees'), r.fee],
        [t('parts.penalties'), r.penalty],
        [t('parts.tax'), r.tax],
        [t('receipt.excess'), r.excess],
      ]
    : [];
  return (
    <Dialog open={!!r} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="sm"
        title={r ? t('receipt.title', { receiptNo: r.receiptNo }) : ''}
        footer={
          <Button variant="outline" onClick={onClose}>
            {t('receipt.close')}
          </Button>
        }
      >
        {r ? (
          <div className="space-y-3 text-sm">
            <div className="text-center">
              <p className="text-xs text-muted-foreground">{t('receipt.amount')}</p>
              <p className="text-2xl font-bold tabular">{money(r.amount, currency)}</p>
              {r.status !== 'POSTED' ? <BorrowerStatus status={r.status} className="mt-1" /> : null}
            </div>
            <dl className="space-y-1">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{t('receipt.time')}</dt>
                <dd className="text-end">{dateTime(r.receivedAt)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{t('receipt.channel')}</dt>
                <dd>{t.has(`channels.${r.channel}`) ? t(`channels.${r.channel}`) : r.channel}</dd>
              </div>
            </dl>
            <div>
              <p className="mb-1 text-xs font-semibold text-muted-foreground">
                {t('receipt.split')}
              </p>
              <dl className="space-y-1 rounded-control bg-surface-muted p-3">
                {split
                  .filter(([, value]) => value > 0)
                  .map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <dt>{label}</dt>
                      <dd className="tabular">{money(value, currency)}</dd>
                    </div>
                  ))}
              </dl>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** The payment being waited on: one this page started (with its token), or one found pending on the loan. */
interface Waiting {
  transactionId: string;
  amount: number;
  token: string | null;
  startedAt: number;
  until: number;
}

/**
 * Repaying from the wallet: the backend asks the gateway for a payment, the
 * super app raises the customer's PIN prompt with the token, and the page
 * watches the payment until the gateway's callback settles it. The customer
 * can raise the prompt again or stop waiting, a payment already pending on the
 * loan is picked up instead of refused, and the figures refresh when it lands.
 */
function RepayPanel({
  loan,
  pending,
  updatedAt,
}: Readonly<{ loan: Loan; pending: PendingPayment | null; updatedAt: number }>) {
  const t = useTranslations('lending.app.repay');
  const te = useTranslations('errors');
  const money = useMoney();
  const time = useBorrowerTime();
  const qc = useQueryClient();
  const repay = useRepay();
  const [amount, setAmount] = useState(
    minorToInput(
      loan.amountDueNow > 0
        ? loan.amountDueNow
        : (loan.nextInstallment?.amount ?? loan.outstanding.total),
    ),
  );
  const [waiting, setWaiting] = useState<Waiting | null>(() => resumeOf(pending));
  const [completed, setCompleted] = useState<{
    amount: number;
    receiptNo: string | null;
    at: number;
  } | null>(null);
  const [stopped, setStopped] = useState(false);
  const [handoffFailed, setHandoffFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const status = usePaymentStatus(
    stopped ? null : (waiting?.transactionId ?? null),
    waiting?.until,
  );
  const state = status.data?.status;

  // On every fresh read of the loan, a payment still open on it is waited on
  // instead of being shown as an error: say, after a second Pay was refused
  // because of it. Clicking "Try again" does not read the loan, so it shows the
  // form; the next refused Pay reads it and picks the payment up.
  const pendingId = pending?.transactionId ?? null;
  useEffect(() => {
    if (!pending || stopped || waiting) return;
    setError(null);
    setWaiting(resumeOf(pending));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on each new read of the loan, not on local state
  }, [pendingId, updatedAt]);

  // A ticking clock while waiting, so the customer sees the page is alive.
  useEffect(() => {
    if (!waiting || stopped) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [waiting, stopped]);

  // The payment landed: record it and refresh every figure on the page.
  useEffect(() => {
    if (state !== 'COMPLETED' || !waiting) return;
    setCompleted({
      amount: waiting.amount,
      receiptNo: status.data?.receiptNo ?? null,
      at: Date.now(),
    });
    setWaiting(null);
    void qc.invalidateQueries({ queryKey: lendingKeys.borrowerApp });
  }, [state, waiting, status.data?.receiptNo, qc]);

  const handOff = (token: string) => setHandoffFailed(!requestWalletApproval(token).delivered);

  const value = parseAmount(amount);
  const valid =
    Number.isFinite(value) && value >= 1 && Math.round(value * 100) <= loan.outstanding.total;

  if (completed) {
    return (
      <Alert tone="success" title={t('done')}>
        {t('doneHelp', { amount: money(completed.amount) })}{' '}
        {updatedAt > completed.at
          ? t('doneBalance', { balance: money(loan.outstanding.total, loan.currency) })
          : null}
        {completed.receiptNo ? (
          <span className="mt-1 block font-mono text-xs">{completed.receiptNo}</span>
        ) : null}
      </Alert>
    );
  }
  if (waiting && (state === 'FAILED' || state === 'EXPIRED')) {
    return (
      <Alert
        tone="danger"
        title={t('failed')}
        action={
          <Button size="sm" variant="outline" onClick={() => setWaiting(null)}>
            {t('tryAgain')}
          </Button>
        }
      >
        {t('failedHelp')}
      </Alert>
    );
  }
  if (waiting && (stopped || now >= waiting.until)) {
    return (
      <Alert
        tone="info"
        action={
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setStopped(false);
              setWaiting(null);
            }}
          >
            {t('tryAgain')}
          </Button>
        }
      >
        {t('stopped')}
      </Alert>
    );
  }
  if (waiting) {
    const seconds = Math.max(0, Math.floor((now - waiting.startedAt) / 1000));
    const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    const resumed = !waiting.token;
    return (
      <Card className="space-y-3 p-4 text-sm" role="status" aria-live="polite">
        <p className="font-semibold">{t('paying', { amount: money(waiting.amount) })}</p>
        <ol className="space-y-2">
          <Step done>{t('steps.sent')}</Step>
          <Step active>
            {t('steps.approve')}
            <span className="block text-xs text-muted-foreground">
              {resumed
                ? t('pending', { amount: money(waiting.amount), time: time(waiting.until) })
                : t('waitingFor', { time: elapsed })}
            </span>
          </Step>
          <Step>{t('steps.applied')}</Step>
        </ol>
        {handoffFailed ? <p className="text-xs text-warning">{t('openWallet')}</p> : null}
        <div className="grid gap-2">
          {waiting.token ? (
            <Button onClick={() => handOff(waiting.token!)}>{t('showAgain')}</Button>
          ) : null}
          <Button variant="ghost" onClick={() => setStopped(true)}>
            {t('stopWaiting')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{t('reassure')}</p>
      </Card>
    );
  }
  if (loan.status !== 'ACTIVE') return null;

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
          autoComplete="off"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-invalid={!valid}
          aria-describedby={valid ? undefined : 'repay-amount-error'}
        />
        {!valid ? (
          <p id="repay-amount-error" className="text-xs text-danger">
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
          setHandoffFailed(false);
          try {
            const res = await repay.mutateAsync({ loanId: loan.id, amount: cleanAmount(amount) });
            const started = res.data as Started;
            const paid = Math.round(value * 100);
            if (started.status === 'COMPLETED') {
              setCompleted({ amount: paid, receiptNo: started.receiptNo, at: Date.now() });
              void qc.invalidateQueries({ queryKey: lendingKeys.borrowerApp });
              return;
            }
            const startedAt = Date.now();
            setWaiting({
              transactionId: started.transactionId,
              amount: paid,
              token: started.paymentToken,
              startedAt,
              // The server's timeout (a setting), not a guess.
              until: started.expiresAt ? Date.parse(started.expiresAt) : startedAt + WAIT_MS,
            });
            if (started.paymentToken) handOff(started.paymentToken);
          } catch (e) {
            setError(describeError(e, te).message);
            // A payment already waiting on this loan: pick it up instead.
            void qc.invalidateQueries({ queryKey: lendingKeys.borrowerApp });
          }
        }}
      >
        <CheckCircle2 aria-hidden />
        {t('pay')}
      </Button>
      <p className="text-center text-[11px] text-muted-foreground">{t('order')}</p>
    </Card>
  );
}

function resumeOf(pending: PendingPayment | null): Waiting | null {
  return pending
    ? {
        transactionId: pending.transactionId,
        amount: pending.amount,
        token: null,
        startedAt: Date.now(),
        until: Date.parse(pending.expiresAt),
      }
    : null;
}

function Step({
  done,
  active,
  children,
}: Readonly<{ done?: boolean; active?: boolean; children: ReactNode }>) {
  const Icon = done ? CheckCircle2 : active ? Loader2 : Circle;
  return (
    <li className={cn('flex gap-2', !done && !active && 'text-muted-foreground')}>
      <Icon
        className={cn(
          'mt-0.5 size-4 shrink-0',
          done && 'text-success',
          active && 'animate-spin text-primary-text motion-reduce:animate-none',
        )}
        aria-hidden
      />
      <span>{children}</span>
    </li>
  );
}

function LoanSkeleton() {
  return (
    <div className="space-y-4" aria-busy>
      <Skeleton className="h-5 w-24" />
      <Skeleton className="h-64 w-full rounded-surface" />
      <Skeleton className="h-40 w-full rounded-surface" />
      <Skeleton className="h-20 w-full rounded-surface" />
    </div>
  );
}
