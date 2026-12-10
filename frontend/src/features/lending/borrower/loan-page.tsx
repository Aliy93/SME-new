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
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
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
  useInstallmentsText,
} from './borrower-format';
import { installmentsCovered, keypadInput, repaidSoFar, typedAmount } from './borrower-logic';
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
  ToneIcon,
} from './mini/ui';
import { abortPendingPayment, nextPaint, startPendingPayment } from './payment-watch';
import { requestWalletApproval } from './superapp-bridge';
import { useBorrowerLoan, useKnownLenders, useRepay } from './use-borrower-app';

type Detail = ApiSchemas['LendingBorrowerLoanDetail'];
type Loan = Detail['loan'];
type Repayment = Detail['repayments'][number];
type Started = ApiSchemas['LendingRepaymentStarted'];

/**
 * One loan, laid out like gebeya-new's loan details: what is left to pay and
 * where the loan stands, the next payment, what makes up the total, the
 * schedule and the payments made (each with its receipt). Repaying opens a
 * sheet with a keypad; the wallet payment is then followed on a screen of its
 * own, raised by the app's frame (payment-watch).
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
      <LoanView detail={detail.data} />
    </>
  );
}

function LoanView({ detail }: Readonly<{ detail: Detail }>) {
  const t = useTranslations('lending.app.loans');
  const tr = useTranslations('lending.app.repay');
  const date = useBorrowerDate();
  const time = useBorrowerTime();
  const money = useMoney();
  const params = useSearchParams();
  const lenders = useKnownLenders();
  const { loan, repayments, pendingPayment } = detail;
  const color = lenders.find((p) => p.name === loan.providerName)?.colorHex;
  const [paying, setPaying] = useState(false);
  const wallet = useWalletRepayment(loan, () => setPaying(false));
  const [receipt, setReceipt] = useState<Repayment | null>(null);
  // Every figure below is worked out by the server (overdue principal, charges and credit included).
  const next = loan.nextInstallment;
  // Behind on an installment: what is due now leads, as on the home screen.
  const overdue = loan.daysPastDue > 0 && loan.amountDueNow > 0;
  const charges =
    loan.outstanding.interest +
    loan.outstanding.fee +
    loan.outstanding.penalty +
    loan.outstanding.tax;
  const active = loan.status === 'ACTIVE';
  // Nothing is repaid while the bank checks the money arrived (the server refuses it too),
  // nor while a payment made at the bank is being recorded, or one already waits for its PIN.
  const canPay =
    active &&
    !loan.payoutUnconfirmed &&
    !loan.staffRepaymentPending &&
    loan.outstanding.total > 0 &&
    !pendingPayment;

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
        {loan.staffRepaymentPending ? (
          // Staff recorded a payment a second person has yet to check: it is not paid twice.
          <Notice tone="blue" role="status" icon={<Clock />} className="mini-rise mb-3">
            {t('staffRepaymentPending')}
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

        {pendingPayment ? (
          // Started elsewhere, or before the app was reopened: it is checked again until it settles.
          <Notice tone="blue" role="status" icon={<Wallet />}>
            {tr('pending', {
              amount: money(pendingPayment.amount, loan.currency),
              time: time(pendingPayment.expiresAt),
            })}
          </Notice>
        ) : null}

        {overdue ? (
          <section
            className={cn(card, 'flex items-start gap-3 p-4')}
            aria-labelledby="next-payment"
          >
            <ToneIcon tone="red">
              <CalendarClock />
            </ToneIcon>
            <div className="min-w-0 flex-1 space-y-0.5">
              <h2 id="next-payment" className="text-xs text-stone-500">
                {t('overdueNow')}
              </h2>
              <p className="text-[15px] font-bold text-stone-900 tabular-nums">
                {t('dueNow', { amount: money(loan.amountDueNow) })}
              </p>
              <p className="text-[13px] text-stone-600">
                {t('madeOfLate', {
                  principal: money(Math.max(0, loan.amountDueNow - charges)),
                  charges: money(charges),
                })}
              </p>
            </div>
          </section>
        ) : next ? (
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

/**
 * How long a payment waits for its PIN when the server gives no expiry: the
 * server's own default (PAYMENT_WINDOW_MINUTES). The server normally says when
 * the payment expires, so both always wait as long.
 */
const WAIT_MS = 2 * 60_000;

/**
 * Repaying from the wallet, in GuessLow's order: the backend asks the gateway
 * for a payment; the waiting screen is raised (payment-watch) with the loan,
 * the installments and the amount on it, and drawn; only then does the token
 * go to the super app, whose PIN prompt opens over it. The app's frame follows
 * the payment from there, whichever screen the borrower comes back to.
 */
function useWalletRepayment(loan: Loan, onStarted: () => void) {
  const te = useTranslations('errors');
  const tr = useTranslations('lending.app.repay');
  const qc = useQueryClient();
  const repay = useRepay();
  const [error, setError] = useState<string | null>(null);

  /** Starts a payment of the typed amount; a second tap while one starts does nothing. */
  const start = async (amountText: string) => {
    if (repay.isPending) return;
    setError(null);
    let started: Started;
    try {
      started = (await repay.mutateAsync({ loanId: loan.id, amount: cleanAmount(amountText) }))
        .data as Started;
    } catch (e) {
      setError(describeError(e, te).message);
      // A payment already waiting on this loan: the page reads it and says so.
      void qc.invalidateQueries({ queryKey: lendingKeys.borrowerApp });
      return;
    }
    const amount = Math.round(parseAmount(amountText) * 100);
    onStarted();
    startPendingPayment(
      {
        transactionId: started.transactionId,
        loanId: loan.id,
        amount,
        currency: loan.currency,
        productName: loan.productName,
        providerName: loan.providerName,
        loanNumber: loan.loanNumber,
        installments: installmentsCovered(loan, amount),
        // The server's timeout (a setting), not a guess.
        until: started.expiresAt ? Date.parse(started.expiresAt) : Date.now() + WAIT_MS,
      },
      started.paymentToken,
    );
    // A test session is paid at once: the first check finds it done.
    if (started.status === 'COMPLETED') return;
    await nextPaint();
    if (!started.paymentToken || !requestWalletApproval(started.paymentToken).delivered) {
      abortPendingPayment(started.transactionId, tr('walletUnavailable'));
    }
  };

  return { start, starting: repay.isPending, error };
}

/** The least a wallet payment can be, in cents (the server's MIN_REPAYMENT). */
const MIN_REPAYMENT = 100;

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
  const installmentsText = useInstallmentsText();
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
  // The least the server takes: 1.00, or all of a smaller balance.
  const least = Math.min(MIN_REPAYMENT, total);
  const valid = Number.isFinite(value) && minor >= least && minor <= total;
  // Which installments this amount pays, said before paying, as the waiting screen says it after.
  const covered = valid ? installmentsCovered(loan, minor) : null;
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
            : t('invalid', { min: minorToInput(least), max: money(total) })}
        </p>
        {covered ? (
          <p className="mt-1 text-[13px] font-semibold text-stone-800">
            {installmentsText(covered, { lead: true })}
          </p>
        ) : null}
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
