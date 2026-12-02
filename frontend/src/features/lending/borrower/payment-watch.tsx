'use client';

import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { lendingKeys } from '../hooks/lending-api';
import { usePaymentStatus } from './use-borrower-app';

/**
 * A wallet payment is settled by the gateway's callback, some seconds after
 * the borrower enters their PIN, and by then the borrower may have left the
 * loan page. As gebeya-new does on `payment:completed` (every open page
 * refreshes, other tabs told over the `payments` channel), the app's frame
 * keeps watching each payment the borrower started, on whatever screen they
 * are on, and the moment it settles every figure is read again.
 *
 * The list lives in sessionStorage, so a payment is still watched when the
 * super app reloads the page; each is dropped once settled or past its window
 * (after which the next visit to a screen reads it anyway).
 */

interface Watched {
  transactionId: string;
  /** When the server stops waiting for its confirmation (ms since epoch). */
  until: number;
}

const STORAGE_KEY = 'lending-app.payments-in-flight';
const CHANNEL = 'payments';
const NONE: Watched[] = [];

let watched: Watched[] | null = null;
const settled = new Set<string>();
const listeners = new Set<() => void>();

function read(): Watched[] {
  if (watched) return watched;
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]');
    watched = Array.isArray(stored)
      ? stored.filter(
          (p): p is Watched => typeof p?.transactionId === 'string' && typeof p?.until === 'number',
        )
      : [];
  } catch {
    watched = [];
  }
  return watched;
}

function write(next: Watched[]) {
  watched = next;
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private mode or storage full: watched for this page's life only.
  }
  for (const listener of listeners) listener();
}

function forget(transactionId: string) {
  const current = read();
  if (current.some((p) => p.transactionId === transactionId)) {
    write(current.filter((p) => p.transactionId !== transactionId));
  }
}

/** Watches a payment that waits for its confirmation until `until`, on every screen. */
export function watchPayment(transactionId: string, until: number) {
  if (settled.has(transactionId) || !Number.isFinite(until) || until <= Date.now()) return;
  const current = read();
  if (current.some((p) => p.transactionId === transactionId && p.until === until)) return;
  write([...current.filter((p) => p.transactionId !== transactionId), { transactionId, until }]);
}

/**
 * A payment settled (whoever noticed first: the loan page or the frame): it is
 * no longer watched, the borrower's figures are read again, and the app's
 * other tabs are told. Once per payment.
 */
export function paymentSettled(qc: QueryClient, transactionId: string) {
  if (settled.has(transactionId)) return;
  settled.add(transactionId);
  forget(transactionId);
  void qc.invalidateQueries({ queryKey: lendingKeys.borrowerApp });
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage({ transactionId });
    channel.close();
  } catch {
    // No BroadcastChannel in this webview: this tab is refreshed all the same.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Watches the borrower's payments in flight; rendered once, by the app's frame. */
export function PaymentWatcher() {
  const qc = useQueryClient();
  const list = useSyncExternalStore(subscribe, read, () => NONE);

  // A payment that settled in another tab of the app.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => void qc.invalidateQueries({ queryKey: lendingKeys.borrowerApp });
    return () => channel.close();
  }, [qc]);

  return list.map((p) => <WatchPayment key={p.transactionId} {...p} />);
}

function WatchPayment({ transactionId, until }: Readonly<Watched>) {
  const qc = useQueryClient();
  const status = usePaymentStatus(transactionId, until).data?.status;

  useEffect(() => {
    if (status && status !== 'PENDING') paymentSettled(qc, transactionId);
  }, [status, qc, transactionId]);

  // Past its window it stops being watched: a later confirmation shows on the next visit.
  useEffect(() => {
    const timer = setTimeout(() => forget(transactionId), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [transactionId, until]);

  return null;
}

/** For tests (after unmounting): forgets every payment; the next read is from storage, as after a reload. */
export function resetPaymentWatch() {
  settled.clear();
  watched = null;
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // nothing stored
  }
}
