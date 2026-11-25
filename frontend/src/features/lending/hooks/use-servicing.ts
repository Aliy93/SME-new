'use client';

import { useLendingAction, useLendingData, useLendingPage, type LendingQuery } from './lending-api';

/** Loans and repayments (component → hook → /api/lending/loans, /repayments). */

const seg = encodeURIComponent;

export const useLoans = (query: LendingQuery) =>
  useLendingPage<'GET /lending/loans'>('/loans', query);

export const useLoan = (id: string) =>
  useLendingData<'GET /lending/loans/{id}'>(`/loans/${seg(id)}`);

export const useRequestManualRepayment = () =>
  useLendingAction<
    'POST /lending/loans/{id}/repayments',
    {
      id: string;
      amount: string;
      reference: string;
      source: string;
      paidOn: string;
      evidenceId?: string | null;
      note?: string;
    }
  >(({ id, ...body }) => ({ path: `/loans/${seg(id)}/repayments`, body }));

/** What the loan owed on a day, and how far back a payment may be dated. */
export const usePaymentDate = (id: string, date: string, enabled: boolean) =>
  useLendingData<'GET /lending/loans/{id}/payment-date'>(
    `/loans/${seg(id)}/payment-date`,
    { date },
    { enabled, background: true },
  );

export const useUploadRepaymentReceipt = () =>
  useLendingAction<
    'POST /lending/loans/{id}/repayment-evidence',
    { loanId: string; file: { name: string; content: string } }
  >(({ loanId, file }) => ({ path: `/loans/${seg(loanId)}/repayment-evidence`, body: { file } }), {
    invalidates: false,
  });

export const useUnbookedPayments = (query: LendingQuery) =>
  useLendingPage<'GET /lending/payments/unbooked'>('/payments/unbooked', query);

export const useRequestSettlement = () =>
  useLendingAction<
    'POST /lending/payments/{id}/settle',
    { id: string; amount: string; reference: string; paidOn: string; note?: string }
  >(({ id, ...body }) => ({ path: `/payments/${seg(id)}/settle`, body }));

export const useRequestWriteOff = () =>
  useLendingAction<'POST /lending/loans/{id}/write-off', { id: string; reason: string }>(
    ({ id, reason }) => ({ path: `/loans/${seg(id)}/write-off`, body: { reason } }),
  );

export const useRequestRefund = () =>
  useLendingAction<
    'POST /lending/loans/{id}/refund',
    { id: string; amount: string; reference: string }
  >(({ id, ...body }) => ({ path: `/loans/${seg(id)}/refund`, body }));

export const useRepayments = (query: LendingQuery) =>
  useLendingPage<'GET /lending/repayments'>('/repayments', query);

export const useRepaymentTotals = (query: LendingQuery) =>
  useLendingData<'GET /lending/repayments/totals'>('/repayments/totals', query);

export const useRequestRepaymentReversal = () =>
  useLendingAction<'POST /lending/repayments/{id}/reverse', { id: string; reason: string }>(
    ({ id, reason }) => ({ path: `/repayments/${seg(id)}/reverse`, body: { reason } }),
  );
