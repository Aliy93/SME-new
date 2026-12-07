'use client';

import { ShieldCheck, Wallet, XCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { cn } from '@/shared/lib/cn';
import { useMoney } from '../hooks/use-money';
import { useInstallmentsText } from './borrower-format';
import { btn, card, Row, SuccessMark } from './mini/ui';
import type { PendingPayment } from './payment-watch';

/**
 * `waiting` covers the whole hand-off: the token going to the super app, the
 * PIN prompt, and the gateway's confirmation reaching us. A failure the server
 * reports is shown as `waiting` for a grace period first (payment-watch).
 * `stopped`: the payment's window closed with no answer either way.
 */
export type PaymentStatus = 'waiting' | 'success' | 'failed' | 'stopped';

/**
 * A wallet payment as a screen of its own, from the hand-off to the verdict,
 * as GuessLow shows a bid fee being paid. The borrower leaves the webview for
 * the super app's PIN prompt and comes back to whatever was on screen: a note
 * under a loan page that still offers "Repay" reads as though nothing was
 * paid. This screen has one thing on it — what is being paid, for which loan
 * and which installments — survives the trip out and back, and cannot be
 * dismissed until there is an answer.
 */
export function PaymentStatusPage({
  status,
  payment,
  receiptNo,
  message,
  onDone,
  onShowAgain,
  onLeave,
}: Readonly<{
  status: PaymentStatus;
  payment: PendingPayment;
  receiptNo: string | null;
  /** Why it failed, when there is something more specific than the usual words. */
  message: string | null;
  /** Only offered once the payment has settled. */
  onDone: () => void;
  /** Raises the PIN prompt again; only while this page still holds the payment's token. */
  onShowAgain?: () => void;
  /** Closes a wait picked back up from the server: no PIN prompt is open on this page. */
  onLeave?: () => void;
}>) {
  const t = useTranslations('lending.app.repay');
  const money = useMoney();
  const installmentsText = useInstallmentsText();
  const settled = status !== 'waiting';
  const { installments } = payment;

  const title = {
    waiting: t('waiting'),
    success: t('done'),
    failed: t('failed'),
    stopped: t('stoppedTitle'),
  }[status];
  const text = {
    waiting: t('approveInWallet'),
    success: t('doneHelp', { amount: money(payment.amount, payment.currency) }),
    failed: message ?? t('failedHelp'),
    stopped: t('stopped'),
  }[status];

  return (
    <DialogPrimitive.Root open>
      <DialogPrimitive.Portal>
        {/* Opaque: this is a page, and anything showing through is something to tap mid-payment. */}
        <DialogPrimitive.Overlay className="fixed inset-0 z-[90] bg-[#fbfaf7]" />
        <DialogPrimitive.Content
          aria-describedby="payment-status-text"
          // Nothing dismisses it while the money is in flight; a way out appears with the answer.
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => {
            e.preventDefault();
            if (settled) onDone();
          }}
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-y-auto px-6 pt-[calc(env(safe-area-inset-top)+2rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)] text-stone-900 outline-none"
        >
          <div className="flex w-full max-w-sm flex-col items-center text-center">
            <div className="relative flex size-24 items-center justify-center" aria-hidden>
              {status === 'waiting' ? (
                <>
                  <span className="absolute inset-1 animate-ping rounded-full bg-gold/25 [animation-duration:2.2s] motion-reduce:animate-none" />
                  <span className="relative flex size-20 items-center justify-center rounded-full bg-white shadow-md ring-2 ring-gold/40">
                    <Wallet className="size-9 text-gold-ink" />
                  </span>
                </>
              ) : status === 'success' ? (
                <SuccessMark className="size-20" />
              ) : (
                <span
                  className={cn(
                    'mini-pop flex size-20 items-center justify-center rounded-full bg-white shadow-md ring-2',
                    status === 'failed' ? 'ring-red-200' : 'ring-stone-200',
                  )}
                >
                  {status === 'failed' ? (
                    <XCircle className="size-10 text-red-600" />
                  ) : (
                    <Wallet className="size-9 text-stone-500" />
                  )}
                </span>
              )}
            </div>

            {/* Announced, not only drawn: the borrower may be looking at the wallet when it changes. */}
            <div aria-live="polite" className="w-full">
              <DialogPrimitive.Title
                className={cn(
                  'mt-6 text-2xl leading-tight font-extrabold tracking-tight',
                  status === 'success' && 'text-emerald-700',
                  status === 'failed' && 'text-red-700',
                )}
              >
                {title}
              </DialogPrimitive.Title>
              <p
                id="payment-status-text"
                className="mx-auto mt-2 max-w-[20rem] text-sm leading-relaxed text-stone-600"
              >
                {text}
              </p>
            </div>

            {/* What is being paid: the loan, the installments, the amount. */}
            <section className={cn(card, 'mt-7 w-full overflow-hidden text-start')}>
              <div className="px-4 py-3">
                <p className="truncate text-sm font-bold">
                  {payment.productName} · {payment.providerName}
                </p>
                <p className="mt-0.5 font-mono text-xs text-stone-500">{payment.loanNumber}</p>
              </div>
              <dl className="space-y-2.5 border-t border-stone-100 bg-stone-50/70 px-4 py-3.5">
                {installments ? (
                  <Row
                    label={t('for')}
                    value={<span className="font-semibold">{installmentsText(installments)}</span>}
                  />
                ) : null}
                <Row
                  strong
                  label={status === 'success' ? t('paid') : t('amountToPay')}
                  value={money(payment.amount, payment.currency)}
                />
                {receiptNo ? (
                  <Row
                    label={t('receipt')}
                    value={<span className="font-mono text-xs">{receiptNo}</span>}
                  />
                ) : null}
              </dl>
            </section>

            {status === 'waiting' ? (
              <>
                <p className="mt-6 flex items-start gap-2 rounded-2xl bg-stone-100 px-3.5 py-2.5 text-start text-xs leading-relaxed text-stone-600">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {t('reassure')}
                </p>
                {onShowAgain ? (
                  <button
                    type="button"
                    className={cn(btn.ghost, 'mt-3 w-full')}
                    onClick={onShowAgain}
                  >
                    {t('showAgain')}
                  </button>
                ) : null}
                {onLeave ? (
                  <button type="button" className={cn(btn.ghost, 'mt-3 w-full')} onClick={onLeave}>
                    {t('leaveWaiting')}
                  </button>
                ) : null}
              </>
            ) : (
              <button
                type="button"
                // The answer's way out takes focus, so it is the next thing read.
                autoFocus
                className={cn(status === 'success' ? btn.primary : btn.outline, 'mt-6 w-full')}
                onClick={onDone}
              >
                {status === 'failed' ? t('tryAgain') : t('close')}
              </button>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
