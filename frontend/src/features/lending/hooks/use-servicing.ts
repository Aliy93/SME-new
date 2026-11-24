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
    { id: string; amount: string; reference: string; note?: string }
  >(({ id, ...body }) => ({ path: `/loans/${seg(id)}/repayments`, body }));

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
