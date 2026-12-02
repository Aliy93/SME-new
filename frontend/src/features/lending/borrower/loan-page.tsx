'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownLeft,
  CalendarClock,
  Clock,
  Check,
  ChevronRight,
  Delete,
  Loader2,
  ReceiptText,
  Wallet,
  XCircle,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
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
import { keypadInput, repaidSoFar, typedAmount } from './borrower-logic';
import { BorrowerStatus } from './borrower-status';
import { ActionBar, MiniHeader, MiniMain } from './mini/mini-shell';
import {
  btn,
  card,
  fillOf,
  MiniQueryError,
  MiniSheet,
  Money,
  Notice,
  Row,
  Skeleton,
  statusTone,
  SuccessMark,
  ToneIcon,
} from './mini/ui';
import { paymentSettled, watchPayment } from './payment-watch';
import { requestWalletApproval } from './superapp-bridge';
import { useBorrowerLoan, useKnownLenders, usePaymentStatus, useRepay } from './use-borrower-app';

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

/**
 * One loan, laid out like gebeya-new's loan details: what is left to pay and
 * where the loan stands, the next payment, what makes up the total, the
 * schedule and the payments made (each with its receipt). Repaying opens a
 * sheet with a keypad; the wallet payment is then followed on the page.
 */
export function BorrowerLoanPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.app.loans');
  const detail = useBorrowerLoan(id);
  const header = (
    <MiniHeader back="/loans" title={t('detailTitle')} subtitle={detail.data?.loan.productName} />
  );
  if (detail.isPending) {
    return (
      <>
        {header}
        <LoanSkeleton />
      </>
    );
  }
  if (detail.error || !detail.data) {
    return (
      <>
        {header}
        <MiniMain>
          <MiniQueryError error={detail.error} onRetry={() => detail.refetch()} />
        </MiniMain>
      </>
    );
  }
  return (
    <>
      {header}
      <LoanView detail={detail.data} updatedAt={detail.dataUpdatedAt} />
    </>
  );
}

function LoanView({ detail, updatedAt }: Readonly<{ detail: Detail; updatedAt: number }>) {
  const t = useTranslations('lending.app.loans');
  const tr = useTranslations('lending.app.repay');
  const date = useBorrowerDate();
  const money = useMoney();
  const params = useSearchParams();
  const lenders = useKnownLenders();
  const { loan, repayments, pendingPayment } = detail;
  const color = lenders.find((p) => p.name === loan.providerName)?.colorHex;
  const wallet = useWalletRepayment(loan, pendingPayment, updatedAt);
  const [paying, setPaying] = useState(false);
  const [receipt, setReceipt] = useState<Repayment | null>(null);
  // Every figure below is worked out by the server (overdue principal, charges and credit included).
  const next = loan.nextInstallment;
  const active = loan.status === 'ACTIVE';
  // Nothing is repaid while the bank checks the money arrived (the server refuses it too).
  const canPay =
    active &&
    !loan.payoutUnconfirmed &&
    loan.outstanding.total > 0 &&
    (wallet.phase === 'idle' || wallet.phase === 'completed');

  // "Repay" on the list or the home screen opens the sheet on arrival, when the
  // loan can take a payment then (not later, when a waiting one settles).
  const asked = useRef(params.get('pay') === '1');
  useEffect(() => {
    if (!asked.current) return;
    asked.current = false;
    if (canPay) setPaying(true);
    const url = new URL(window.location.href);
    url.searchParams.delete('pay');
    window.history.replaceState(null, '', url.pathname + url.search);
  }, [canPay]);

  // Once a payment is under way (or already done), the sheet has done its part.
  useEffect(() => {
    if (wallet.phase === 'waiting' || wallet.phase === 'completed') setPaying(false);
  }, [wallet.phase]);

  const parts: Array<[string, number]> = [
    [t('parts.principal'), loan.outstanding.principal],
    [t('parts.interest'), loan.outstanding.interest],
    [t('parts.fees'), loan.outstanding.fee],
    [t('parts.penalties'), loan.outstanding.penalty],
    [t('parts.tax'), loan.outstanding.tax],
  ];

  return (
    <>
      <MiniMain>
        {loan.payoutUnconfirmed ? (
          // The bank has not confirmed the money arrived: the loan is cancelled if it did not.
          <Notice tone="amber" role="status" icon={<Clock />} className="mini-rise mb-3">
            {t('payoutUnconfirmed', { account: loan.disbursementAccount.slice(-4) })}
          </Notice>
        ) : null}
        <section className={cn(card, 'mini-rise p-5')} aria-labelledby="loan-owed">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold text-stone-500">
                {loan.productName} · {loan.providerName}
              </p>
              <p id="loan-owed" className="mt-2 text-xs text-stone-500">
                {loan.status === 'PAID_OFF' ? t('repaidInFull') : t('owedToday')}
              </p>
              <Money
                amount={
                  loan.status === 'PAID_OFF' ? repaidSoFar(loan.lifetime) : loan.outstanding.total
                }
                currency={loan.currency}
                className="block text-[30px] leading-tight font-extrabold text-stone-900"
              />
            </div>
            <BorrowerStatus status={loan.status} />
          </div>
          {loan.daysPastDue > 0 ? (
            <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-red-700">
              <AlertTriangle className="size-4" aria-hidden />
              {t('overdue', { days: loan.daysPastDue })}
            </p>
          ) : null}
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-stone-100 pt-3 text-[13px]">
            <div className="min-w-0">
              <dt className="text-stone-500">{t('borrowed')}</dt>
              <dd className="truncate font-semibold text-stone-900 tabular-nums">
                {money(loan.principal, loan.currency)}
              </dd>
            </div>
            <div className="min-w-0 text-end">
              <dt className="text-stone-500">{t('repaidSoFar')}</dt>
              <dd className="truncate font-semibold text-stone-900 tabular-nums">
                {money(repaidSoFar(loan.lifetime), loan.currency)}
              </dd>
            </div>
          </dl>
          {loan.credit > 0 ? (
            <p className="mt-3 rounded-2xl bg-emerald-50 px-3 py-2 text-[13px] font-medium text-emerald-800">
              {t('credit', { amount: money(loan.credit) })}
            </p>
          ) : null}
        </section>

        <WalletStatus wallet={wallet} loan={loan} color={color} onRetry={() => setPaying(true)} />

        {next ? (
          <section
            className={cn(card, 'flex items-start gap-3 p-4')}
            aria-labelledby="next-payment"
          >
            <ToneIcon tone={loan.daysPastDue > 0 ? 'red' : 'amber'}>
              <CalendarClock />
            </ToneIcon>
            <div className="min-w-0 flex-1 space-y-0.5">
              <h2 id="next-payment" className="text-xs text-stone-500">
                {t('nextPayment')}
              </h2>
              <p className="text-[15px] font-bold text-stone-900 tabular-nums">
                {t('payBy', { amount: money(next.amount), date: date(next.dueDate) })}
              </p>
              <p className="text-[13px] text-stone-600">
                {t('madeOf', {
                  principal: money(next.principalDueBy),
                  charges: money(next.charges),
                })}
                {loan.credit > 0 ? ` ${t('lessCredit', { credit: money(loan.credit) })}` : null}
              </p>
              {next.payToday > 0 && next.payToday < next.amount ? (
                <p className="text-[13px] font-medium text-emerald-700">
                  {t('payToday', { amount: money(next.payToday) })}
                </p>
              ) : null}
            </div>
          </section>
        ) : null}

        {loan.status !== 'PAID_OFF' ? (
          <section className={cn(card, 'p-5')} aria-labelledby="loan-parts">
            <h2 id="loan-parts" className="text-[15px] font-semibold text-stone-900">
              {t('whatMakesUp')}
            </h2>
            <dl className="mt-2.5 space-y-2">
              {parts.map(([label, value]) => (
                <Row key={label} label={label} value={money(value)} />
              ))}
              <Row
                strong
                label={t('total')}
                value={money(loan.outstanding.total, loan.currency)}
                className="border-t border-stone-100 pt-2.5"
              />
            </dl>
          </section>
        ) : null}

        <section className={cn(card, 'p-5')} aria-labelledby="loan-facts">
          <h2 id="loan-facts" className="text-[15px] font-semibold text-stone-900">
            {t('aboutLoan')}
          </h2>
          <dl className="mt-2.5 space-y-2">
            <Row
              label={t('details.borrowed')}
              value={
                loan.disbursementDate
                  ? t('details.borrowedOn', {
                      amount: money(loan.principal),
                      date: date(loan.disbursementDate),
                    })
                  : money(loan.principal)
              }
            />
            <Row
              label={t('details.paidTo')}
              value={t('details.account', { account: lastFour(loan.disbursementAccount) })}
            />
            {loan.maturityDate ? (
              <Row label={t('details.lastDay')} value={date(loan.maturityDate)} />
            ) : null}
            <Row
              label={t('loanNumber')}
              value={<span className="font-mono text-[13px]">{loan.loanNumber}</span>}
            />
          </dl>
        </section>

        {loan.installments.length ? (
          <section className={cn(card, 'overflow-hidden')} aria-labelledby="loan-schedule">
            <h2
              id="loan-schedule"
              className="px-5 pt-4 pb-1 text-[15px] font-semibold text-stone-900"
            >
              {t('schedule')}
            </h2>
            <ol className="divide-y divide-stone-100">
              {loan.installments.map((i) => {
                // Each row shows its own principal; the "to be on track" total, which
                // also counts earlier unpaid rows, is shown once, in Next payment.
                const principalLeft = i.principalDue - i.principalPaid;
                const isNext = next?.number === i.number;
                const tone = statusTone(i.status);
                return (
                  <li
                    key={i.number}
                    className={cn('flex items-center gap-3 px-5 py-3', isNext && 'bg-gold-soft/40')}
                    aria-current={isNext ? 'step' : undefined}
                  >
                    <ToneIcon
                      tone={tone === 'neutral' && isNext ? 'brand' : tone}
                      className="size-8 text-xs font-bold"
                    >
                      {i.status === 'PAID' ? <Check /> : i.number}
                    </ToneIcon>
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          'block text-sm text-stone-900',
                          isNext ? 'font-semibold' : 'font-medium',
                        )}
                      >
                        {date(i.dueDate)}
                      </span>
                      <span className="block text-xs text-stone-500">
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
            </ol>
          </section>
        ) : null}

        <section className={cn(card, 'overflow-hidden')} aria-labelledby="loan-payments">
          <h2
            id="loan-payments"
            className="px-5 pt-4 pb-1 text-[15px] font-semibold text-stone-900"
          >
            {t('payments')}
          </h2>
          {repayments.length === 0 ? (
            <p className="flex items-center gap-2 px-5 pt-2 pb-5 text-sm text-stone-500">
              <ReceiptText className="size-4" aria-hidden />
              {t('noPayments')}
            </p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {repayments.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setReceipt(r)}
                    className="mini-pressable flex w-full items-center gap-3 px-5 py-3 text-start hover:bg-stone-50 focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none focus-visible:ring-inset"
                    aria-label={t('receipt.title', { receiptNo: r.receiptNo })}
                  >
                    <ToneIcon
                      tone={r.status === 'POSTED' ? 'green' : statusTone(r.status)}
                      className="size-9"
                    >
                      <ArrowDownLeft className="size-4" />
                    </ToneIcon>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-stone-900">
                        {date(r.valueDate)}
                      </span>
                      <span className="block font-mono text-xs text-stone-500">{r.receiptNo}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="text-sm font-semibold text-emerald-700 tabular-nums">
                        {money(r.amount)}
                      </span>
                      {r.status !== 'POSTED' ? <BorrowerStatus status={r.status} /> : null}
                    </span>
                    <ChevronRight
                      className="size-4 shrink-0 text-stone-400 rtl:rotate-180"
                      aria-hidden
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </MiniMain>

      {canPay ? (
        <ActionBar>
          <button
            type="button"
            className={cn(btn.primary, 'w-full')}
            style={fillOf(color)}
            onClick={() => setPaying(true)}
          >
            <Wallet aria-hidden />
            {tr('repayLoan')}
          </button>
        </ActionBar>
      ) : null}

      <RepaySheet
        open={paying}
        onOpenChange={setPaying}
        loan={loan}
        color={color}
        starting={wallet.starting}
        error={wallet.error}
        onPay={wallet.start}
      />
      <Receipt repayment={receipt} currency={loan.currency} onClose={() => setReceipt(null)} />
    </>
  );
}

// ── Paying from the wallet ──────────────────────────────────────────────────

/** The payment being waited on: one this page started (with its token), or one found pending on the loan. */
interface Waiting {
  transactionId: string;
  amount: number;
  token: string | null;
  startedAt: number;
  until: number;
}

interface Completed {
  amount: number;
  receiptNo: string | null;
  at: number;
}

type Phase = 'idle' | 'waiting' | 'failed' | 'stopped' | 'completed';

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

/**
 * Repaying from the wallet: the backend asks the gateway for a payment, the
 * super app raises the customer's PIN prompt with the token, and the page
 * watches the payment until the gateway's callback settles it. The customer
 * can raise the prompt again or stop waiting, a payment already pending on the
 * loan is picked up instead of refused, and the figures refresh when it lands.
 */
function useWalletRepayment(loan: Loan, pending: PendingPayment | null, updatedAt: number) {
  const te = useTranslations('errors');
  const qc = useQueryClient();
  const repay = useRepay();
  const [waiting, setWaiting] = useState<Waiting | null>(() => resumeOf(pending));
  const [completed, setCompleted] = useState<Completed | null>(null);
  const [stopped, setStopped] = useState(false);
  const [handoffFailed, setHandoffFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Checked until its window closes, also after the customer stops waiting: a
  // PIN entered later still pays, and the page then says so.
  const status = usePaymentStatus(waiting?.transactionId ?? null, waiting?.until);
  const state = status.data?.status;

  // The app's frame watches it too, so the figures refresh when it lands even
  // if the customer has left this page by then.
  useEffect(() => {
    if (waiting) watchPayment(waiting.transactionId, waiting.until);
  }, [waiting]);

  // On every fresh read of the loan, a payment still open on it is waited on
  // instead of being shown as an error: say, after a second Pay was refused
  // because of it. "Try again" does not read the loan, so it shows the form;
  // the next refused Pay reads it and picks the payment up.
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
    setStopped(false);
    paymentSettled(qc, waiting.transactionId);
  }, [state, waiting, status.data?.receiptNo, qc]);

  const handOff = (token: string) => setHandoffFailed(!requestWalletApproval(token).delivered);

  const phase: Phase = waiting
    ? state === 'FAILED' || state === 'EXPIRED'
      ? 'failed'
      : stopped || now >= waiting.until
        ? 'stopped'
        : 'waiting'
    : completed
      ? 'completed'
      : 'idle';

  /** Starts a payment of the typed amount; a second tap while one starts does nothing. */
  const start = async (amountText: string) => {
    if (repay.isPending) return;
    setError(null);
    setHandoffFailed(false);
    try {
      const res = await repay.mutateAsync({ loanId: loan.id, amount: cleanAmount(amountText) });
      const started = res.data as Started;
      const paid = Math.round(parseAmount(amountText) * 100);
      if (started.status === 'COMPLETED') {
        setCompleted({ amount: paid, receiptNo: started.receiptNo, at: Date.now() });
        paymentSettled(qc, started.transactionId);
        return;
      }
      const startedAt = Date.now();
      setCompleted(null);
      setNow(startedAt);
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
  };

  /** Back to the form after a failure, or after the customer stopped waiting. */
  const reset = () => {
    setStopped(false);
    setWaiting(null);
  };

  return {
    phase,
    waiting,
    completed,
    error,
    handoffFailed,
    now,
    starting: repay.isPending,
    updatedAt,
    start,
    reset,
    stop: () => setStopped(true),
    handOff,
  };
}

type Wallet = ReturnType<typeof useWalletRepayment>;

/** Where the wallet payment stands, on the page under the loan's figures. */
function WalletStatus({
  wallet,
  loan,
  color,
  onRetry,
}: Readonly<{ wallet: Wallet; loan: Loan; color?: string; onRetry: () => void }>) {
  const t = useTranslations('lending.app.repay');
  const money = useMoney();
  const time = useBorrowerTime();
  const { phase, waiting, completed } = wallet;
  const retry = () => {
    wallet.reset();
    onRetry();
  };

  if (phase === 'completed' && completed) {
    return (
      <section
        role="status"
        className={cn(card, 'mini-rise flex flex-col items-center p-6 text-center')}
      >
        <SuccessMark />
        <h2 className="mt-4 text-xl font-extrabold tracking-tight text-stone-900">{t('done')}</h2>
        <p className="mt-1.5 max-w-sm text-sm text-stone-600">
          {t('doneHelp', { amount: money(completed.amount) })}{' '}
          {wallet.updatedAt > completed.at
            ? t('doneBalance', { balance: money(loan.outstanding.total, loan.currency) })
            : null}
        </p>
        {completed.receiptNo ? (
          <p className="mt-2 font-mono text-xs text-stone-500">{completed.receiptNo}</p>
        ) : null}
      </section>
    );
  }
  if (phase === 'failed') {
    return (
      <Notice
        tone="red"
        role="alert"
        icon={<XCircle />}
        title={t('failed')}
        action={
          <button type="button" className={cn(btn.soft, 'h-9 bg-white')} onClick={retry}>
            {t('tryAgain')}
          </button>
        }
      >
        {t('failedHelp')}
      </Notice>
    );
  }
  if (phase === 'stopped') {
    return (
      <Notice
        tone="blue"
        role="status"
        icon={<Wallet />}
        action={
          <button type="button" className={cn(btn.soft, 'h-9 bg-white')} onClick={retry}>
            {t('tryAgain')}
          </button>
        }
      >
        {t('stopped')}
      </Notice>
    );
  }
  if (phase === 'waiting' && waiting) {
    const seconds = Math.max(0, Math.floor((wallet.now - waiting.startedAt) / 1000));
    const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    const resumed = !waiting.token;
    return (
      <section role="status" aria-live="polite" className={cn(card, 'mini-rise space-y-4 p-5')}>
        <div className="flex items-center gap-3">
          <ToneIcon tone="brand">
            <Wallet />
          </ToneIcon>
          <p className="text-[15px] font-semibold text-stone-900">
            {t('paying', { amount: money(waiting.amount) })}
          </p>
        </div>
        <ol className="space-y-3">
          <Step done>{t('steps.sent')}</Step>
          <Step active>
            {t('steps.approve')}
            <span className="mt-0.5 block text-xs font-normal text-stone-500">
              {resumed
                ? t('pending', { amount: money(waiting.amount), time: time(waiting.until) })
                : t('waitingFor', { time: elapsed })}
            </span>
          </Step>
          <Step>{t('steps.applied')}</Step>
        </ol>
        {wallet.handoffFailed ? <Notice tone="amber">{t('openWallet')}</Notice> : null}
        <div className="grid gap-2">
          {waiting.token ? (
            <button
              type="button"
              className={cn(btn.primary, 'w-full')}
              style={fillOf(color)}
              onClick={() => wallet.handOff(waiting.token!)}
            >
              {t('showAgain')}
            </button>
          ) : null}
          <button type="button" className={cn(btn.ghost, 'w-full')} onClick={wallet.stop}>
            {t('stopWaiting')}
          </button>
        </div>
        <p className="text-[13px] leading-snug text-stone-500">{t('reassure')}</p>
      </section>
    );
  }
  return null;
}

function Step({
  done,
  active,
  children,
}: Readonly<{ done?: boolean; active?: boolean; children: ReactNode }>) {
  return (
    <li
      className={cn(
        'flex gap-3 text-sm',
        done || active ? 'font-semibold text-stone-900' : 'text-stone-500',
      )}
    >
      <span
        aria-hidden
        className={cn(
          'flex size-6 shrink-0 items-center justify-center rounded-full',
          done
            ? 'bg-emerald-600 text-white'
            : active
              ? 'bg-gold text-stone-900'
              : 'bg-stone-200 text-stone-500',
        )}
      >
        {done ? (
          <Check className="size-3.5" strokeWidth={3} />
        ) : active ? (
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
        ) : (
          <span className="size-1.5 rounded-full bg-current" />
        )}
      </span>
      <span className="min-w-0 pt-0.5">{children}</span>
    </li>
  );
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'] as const;

/**
 * Repaying, in gebeya-new's sheet: the amount in large type with a keypad
 * (the phone's keyboard stays down; a physical one types into it), quick
 * picks for what is due, what is left after paying, and what is owed.
 */
function RepaySheet({
  open,
  onOpenChange,
  loan,
  color,
  starting,
  error,
  onPay,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  loan: Loan;
  color?: string;
  starting: boolean;
  error: string | null;
  onPay: (amount: string) => Promise<void>;
}>) {
  const t = useTranslations('lending.app.repay');
  const tl = useTranslations('lending.app.loans');
  const money = useMoney();
  const total = loan.outstanding.total;
  const next = loan.nextInstallment;
  const suggested = loan.amountDueNow > 0 ? loan.amountDueNow : (next?.amount ?? total);
  const [amount, setAmount] = useState(() => minorToInput(Math.min(suggested, total)));
  // A filled-in amount: the first key starts a new one.
  const [prefilled, setPrefilled] = useState(true);

  useEffect(() => {
    if (!open) return;
    setAmount(minorToInput(Math.min(suggested, total)));
    setPrefilled(true);
  }, [open, suggested, total]);

  const value = parseAmount(amount);
  const minor = Number.isFinite(value) ? Math.round(value * 100) : Number.NaN;
  const valid = Number.isFinite(value) && value >= 1 && minor <= total;
  const pick = (minorUnits: number) => {
    setAmount(minorToInput(minorUnits));
    setPrefilled(true);
  };
  const press = (key: string) => {
    setAmount((current) => keypadInput(current, key, prefilled));
    setPrefilled(false);
  };
  // Each pick once: what is due now, the next installment's amount, everything.
  const picks: Array<[string, number]> = [];
  if (loan.amountDueNow > 0 && loan.amountDueNow < total) {
    picks.push([t('dueNow', { amount: money(loan.amountDueNow) }), loan.amountDueNow]);
  }
  if (next && next.amount < total && next.amount !== loan.amountDueNow) {
    picks.push([t('nextAmount', { amount: money(next.amount) }), next.amount]);
  }
  picks.push([t('everything', { amount: money(total) }), total]);
  const owed: Array<[string, number]> = [
    [tl('parts.principal'), loan.outstanding.principal],
    [tl('parts.interest'), loan.outstanding.interest],
    [tl('parts.fees'), loan.outstanding.fee],
    [tl('parts.penalties'), loan.outstanding.penalty],
    [tl('parts.tax'), loan.outstanding.tax],
  ];
  const keyClass =
    'mini-pressable flex h-14 items-center justify-center rounded-2xl bg-stone-100 text-2xl font-semibold text-stone-900 hover:bg-stone-200 active:bg-stone-200 focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none';

  return (
    <MiniSheet
      open={open}
      onOpenChange={(isOpen) => (starting ? undefined : onOpenChange(isOpen))}
      title={t('title')}
      description={`${loan.productName} · ${loan.providerName}`}
      footer={
        <>
          {error ? (
            <Notice tone="red" role="alert" className="mb-3">
              {error}
            </Notice>
          ) : null}
          <button
            type="button"
            className={cn(btn.primary, 'w-full')}
            style={valid && !starting ? fillOf(color) : undefined}
            disabled={!valid || starting}
            onClick={() => void onPay(amount)}
          >
            {starting ? (
              <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Wallet aria-hidden />
            )}
            {valid ? t('payAmount', { amount: money(minor, loan.currency) }) : t('pay')}
          </button>
          <p className="mt-2 text-center text-[11px] leading-snug text-stone-500">{t('order')}</p>
        </>
      }
    >
      <div className="text-center">
        <label htmlFor="repay-amount" className="text-xs font-medium text-stone-500">
          {t('amountToPay')}
        </label>
        <div className="mt-1 flex items-baseline justify-center gap-1.5">
          <input
            id="repay-amount"
            inputMode="none"
            autoComplete="off"
            value={amount}
            onChange={(e) => {
              setAmount(typedAmount(e.target.value));
              setPrefilled(false);
            }}
            aria-invalid={!valid}
            aria-describedby="repay-amount-help"
            style={{ '--mini-chars': Math.max(1, amount.length) } as CSSProperties}
            className="mini-amount max-w-full bg-transparent text-center text-[38px] leading-tight font-extrabold text-stone-900 tabular-nums outline-none"
          />
          <span className="text-lg font-semibold text-stone-500">{loan.currency}</span>
        </div>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {picks.map(([label, minorUnits]) => (
            <button
              key={label}
              type="button"
              aria-pressed={minor === minorUnits}
              onClick={() => pick(minorUnits)}
              className={cn(
                btn.chip,
                minor === minorUnits
                  ? 'bg-stone-900 text-white ring-stone-900'
                  : 'bg-stone-100 text-stone-700 ring-transparent hover:bg-stone-200',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <p
          id="repay-amount-help"
          className={cn('mt-3 text-[13px]', valid ? 'text-stone-500' : 'text-red-600')}
        >
          {valid
            ? t('leftAfter', { amount: money(total - minor, loan.currency) })
            : t('invalid', { max: money(total) })}
        </p>
      </div>

      <details className="mt-4 rounded-2xl bg-stone-50 p-3.5 text-[13px]">
        <summary className="cursor-pointer font-semibold text-stone-700">
          {t('whatYouOwe', { amount: money(total, loan.currency) })}
        </summary>
        <dl className="mt-2 space-y-1.5">
          {owed.map(([label, minorUnits]) => (
            <Row key={label} label={label} value={money(minorUnits)} className="text-[13px]" />
          ))}
        </dl>
      </details>

      <div className="mt-4 grid grid-cols-3 gap-2" role="group" aria-label={t('keypad')}>
        {KEYS.map((key) => (
          <button
            key={key}
            type="button"
            className={keyClass}
            onClick={() => press(key)}
            aria-label={key === 'back' ? t('deleteDigit') : undefined}
          >
            {key === 'back' ? <Delete className="size-6 rtl:rotate-180" aria-hidden /> : key}
          </button>
        ))}
      </div>
    </MiniSheet>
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
    <MiniSheet
      open={!!r}
      onOpenChange={(open) => !open && onClose()}
      title={r ? t('receipt.title', { receiptNo: r.receiptNo }) : ''}
      footer={
        <button type="button" className={cn(btn.outline, 'w-full')} onClick={onClose}>
          {t('receipt.close')}
        </button>
      }
    >
      {r ? (
        <div className="space-y-4">
          <div className="flex flex-col items-center text-center">
            <ToneIcon
              tone={r.status === 'POSTED' ? 'green' : statusTone(r.status)}
              className="size-12 [&_svg]:size-6"
            >
              <ArrowDownLeft />
            </ToneIcon>
            <p className="mt-3 text-xs text-stone-500">{t('receipt.amount')}</p>
            <Money
              amount={r.amount}
              currency={currency}
              className="block text-[30px] leading-tight font-extrabold text-stone-900"
            />
            {r.status !== 'POSTED' ? <BorrowerStatus status={r.status} className="mt-1.5" /> : null}
          </div>
          <dl className="space-y-2">
            <Row label={t('receipt.time')} value={dateTime(r.receivedAt)} />
            <Row
              label={t('receipt.channel')}
              value={t.has(`channels.${r.channel}`) ? t(`channels.${r.channel}`) : r.channel}
            />
          </dl>
          <div>
            <p className="mb-1.5 text-xs font-semibold text-stone-500">{t('receipt.split')}</p>
            <dl className="space-y-1.5 rounded-2xl bg-stone-50 p-3.5">
              {split
                .filter(([, value]) => value > 0)
                .map(([label, value]) => (
                  <Row
                    key={label}
                    label={label}
                    value={money(value, currency)}
                    className="text-[13px]"
                  />
                ))}
            </dl>
          </div>
        </div>
      ) : null}
    </MiniSheet>
  );
}

function LoanSkeleton() {
  return (
    <MiniMain busy>
      <Skeleton className="h-48 rounded-3xl" />
      <Skeleton className="h-24 rounded-3xl" />
      <Skeleton className="h-44 rounded-3xl" />
      <Skeleton className="h-36 rounded-3xl" />
    </MiniMain>
  );
}
