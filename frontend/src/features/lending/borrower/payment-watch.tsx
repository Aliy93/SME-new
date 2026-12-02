'use client';

import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { lendingKeys } from '../hooks/lending-api';
import type { InstallmentsCovered } from './borrower-logic';
import { PaymentStatusPage } from './payment-status-page';
import { requestWalletApproval } from './superapp-bridge';
import { usePaymentStatus } from './use-borrower-app';

/**
 * The wallet payment in flight, watched by the app's frame — GuessLow's way of
 * waiting for a bid fee, applied to repayments.
 *
 * Handing the payment token to the super app takes the screen away: the host
 * raises its PIN prompt, and some builds reload the webview underneath. So:
 *
 *  1. the wait is written down (local storage, which survives a webview the
 *     host builds anew) with what its screen shows, and the waiting screen is
 *     raised;
 *  2. the browser is given the frames to draw it (`nextPaint`), and only then
 *     does the token go to the wallet — posted in the same task, the PIN
 *     prompt opened over a page React had not drawn yet, and the borrower came
 *     back to the old one, still spinning on "Pay";
 *  3. the frame asks the server every two seconds, until the payment's window
 *     closes, and picks a wait back up after a reload;
 *  4. a failure the server reports is held for a grace period while the
 *     checks go on: a confirmation can land seconds after the gateway gave up.
 *
 * When it settles, every figure the app shows is read again, and the app's
 * other tabs are told (gebeya-new's `payments` channel).
 */

export interface PendingPayment {
  transactionId: string;
  loanId: string;
  /** Minor units. */
  amount: number;
  currency: string;
  productName: string;
  providerName: string;
  loanNumber: string;
  /** Which installments it pays, so nobody wonders what the money was for. */
  installments: InstallmentsCovered | null;
  /** Epoch ms. */
  startedAt: number;
  /** When the server stops waiting for the confirmation (epoch ms). */
  until: number;
}

const STORAGE_KEY = 'lending-app.payment-in-flight';
const STARTED = 'lending-app:payment-started';
const ABORTED = 'lending-app:payment-aborted';
const CHANNEL = 'payments';

/** How long a failure the server reports stays behind the waiting screen. */
export const FAILURE_GRACE_MS = 15_000;

interface Started {
  record: PendingPayment;
  /** The gateway's token: kept in memory for "show the PIN prompt again", never stored. */
  paymentToken: string | null;
}

/**
 * Kept in the browser's local storage (as recent searches are), because a
 * webview the host builds anew starts a fresh session. Nothing that signs in
 * or pays is in it — the payment token stays in memory — only what the
 * waiting screen shows; it lapses with the payment's window, is cleared the
 * moment the payment settles, and on sign-out. Storage throws in some webview
 * privacy modes: the wait then lives as long as the page.
 */
function write(value: PendingPayment | null) {
  try {
    if (value) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // nothing kept
  }
}

/** Forgets the payment in flight on this device (sign-out). */
export function clearPendingPayment() {
  write(null);
}

/** The payment in flight; anything malformed or past its window is cleared, never resumed. */
export function readPendingPayment(): PendingPayment | null {
  if (typeof window === 'undefined') return null;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingPayment> | null;
    if (
      typeof parsed?.transactionId === 'string' &&
      typeof parsed.until === 'number' &&
      typeof parsed.amount === 'number' &&
      parsed.until > Date.now()
    ) {
      return parsed as PendingPayment;
    }
  } catch {
    // cleared below
  }
  write(null);
  return null;
}

/** Opens the wait: writes it down and raises the waiting screen. Called before the token is handed over. */
export function startPendingPayment(
  payment: Omit<PendingPayment, 'startedAt'>,
  paymentToken: string | null = null,
): PendingPayment {
  const record: PendingPayment = { ...payment, startedAt: Date.now() };
  write(record);
  window.dispatchEvent(new CustomEvent<Started>(STARTED, { detail: { record, paymentToken } }));
  return record;
}

/** Ends a wait that never began: the token did not reach the wallet, so no PIN prompt is coming. */
export function abortPendingPayment(transactionId: string, message: string) {
  write(null);
  window.dispatchEvent(
    new CustomEvent<{ transactionId: string; message: string }>(ABORTED, {
      detail: { transactionId, message },
    }),
  );
}

/**
 * Waits for the browser to draw. A state update only schedules a render; two
 * frames cover React's commit and the paint after it, and the timeout keeps a
 * webview that stopped animating from holding the hand-off back.
 */
export function nextPaint(timeoutMs = 250): Promise<void> {
  if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(finish, 0)));
    setTimeout(finish, timeoutMs);
  });
}

const settledIds = new Set<string>();

/** A payment settled: the borrower's figures are read again and the app's other tabs told. Once per payment. */
export function paymentSettled(qc: QueryClient, transactionId: string) {
  if (settledIds.has(transactionId)) return;
  settledIds.add(transactionId);
  void qc.invalidateQueries({ queryKey: lendingKeys.borrowerApp });
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage({ transactionId });
    channel.close();
  } catch {
    // No BroadcastChannel in this webview: this tab is refreshed all the same.
  }
}

function listen<T>(event: string, handler: (detail: T) => void): () => void {
  const wrapped = (e: Event) => handler((e as CustomEvent<T>).detail);
  window.addEventListener(event, wrapped);
  return () => window.removeEventListener(event, wrapped);
}

type Verdict =
  | { status: 'success'; receiptNo: string | null }
  | { status: 'failed'; message: string | null }
  | { status: 'stopped' };

/** The wallet payment in flight, from any screen; rendered once, by the app's frame. */
export function PaymentWatcher({
  failureGraceMs = FAILURE_GRACE_MS,
}: Readonly<{ failureGraceMs?: number }> = {}) {
  const qc = useQueryClient();
  const [pending, setPending] = useState<PendingPayment | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  /** A failure the server reported, held for FAILURE_GRACE_MS while the checks go on. */
  const [failing, setFailing] = useState(false);
  const failingRef = useRef(false);
  const pendingRef = useRef<PendingPayment | null>(null);
  useEffect(() => {
    failingRef.current = failing;
    pendingRef.current = pending;
  }, [failing, pending]);

  const watching = pending && !verdict ? pending : null;
  const status = usePaymentStatus(watching?.transactionId ?? null, watching?.until);
  const state = status.data?.status;
  const receiptNo = status.data?.receiptNo ?? null;

  const watch = useCallback((record: PendingPayment, paymentToken: string | null) => {
    setPending(record);
    setToken(paymentToken);
    setVerdict(null);
    setFailing(false);
  }, []);

  /** Settled either way: nothing is left to resume, so a reload lands on the app. */
  const settle = useCallback((next: Verdict) => {
    write(null);
    setFailing(false);
    setVerdict(next);
  }, []);

  // A wait already under way when the app loaded: the webview was rebuilt while the wallet had the screen.
  useEffect(() => {
    const resumed = readPendingPayment();
    if (resumed) watch(resumed, null);
  }, [watch]);

  useEffect(() => listen<Started>(STARTED, (s) => watch(s.record, s.paymentToken)), [watch]);

  // The token never reached the wallet: the verdict is already final, no grace to wait out.
  useEffect(
    () =>
      listen<{ transactionId: string; message: string }>(ABORTED, ({ transactionId, message }) => {
        if (pendingRef.current?.transactionId !== transactionId) return;
        setToken(null);
        settle({ status: 'failed', message });
      }),
    [settle],
  );

  // A payment that settled in another tab of the app.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => void qc.invalidateQueries({ queryKey: lendingKeys.borrowerApp });
    return () => channel.close();
  }, [qc]);

  // The server's answer. A confirmation wins at once, even over a failure in its grace period.
  useEffect(() => {
    if (!watching) return;
    if (state === 'COMPLETED') {
      paymentSettled(qc, watching.transactionId);
      settle({ status: 'success', receiptNo });
    } else if (state === 'FAILED' || state === 'EXPIRED') {
      setFailing(true);
    }
  }, [state, receiptNo, watching, qc, settle]);

  const watchedId = watching?.transactionId ?? null;
  const watchedUntil = watching?.until ?? 0;

  useEffect(() => {
    if (!failing || !watchedId) return;
    const timer = setTimeout(() => {
      paymentSettled(qc, watchedId);
      settle({ status: 'failed', message: null });
    }, failureGraceMs);
    return () => clearTimeout(timer);
  }, [failing, watchedId, failureGraceMs, qc, settle]);

  // The window closed with no answer: stop waiting (a held failure is left to its own timer).
  useEffect(() => {
    if (!watchedId) return;
    const timer = setTimeout(
      () => {
        if (failingRef.current) return;
        void qc.invalidateQueries({ queryKey: lendingKeys.borrowerApp });
        settle({ status: 'stopped' });
      },
      Math.max(0, watchedUntil - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [watchedId, watchedUntil, qc, settle]);

  if (!pending) return null;
  return (
    <PaymentStatusPage
      status={verdict?.status ?? 'waiting'}
      payment={pending}
      receiptNo={verdict?.status === 'success' ? verdict.receiptNo : null}
      message={verdict?.status === 'failed' ? verdict.message : null}
      onShowAgain={token ? () => requestWalletApproval(token) : undefined}
      onDone={() => {
        setPending(null);
        setToken(null);
        setVerdict(null);
      }}
    />
  );
}

/** For tests (after unmounting): forgets the payment in flight and which payments settled. */
export function resetPaymentWatch() {
  settledIds.clear();
  write(null);
}
