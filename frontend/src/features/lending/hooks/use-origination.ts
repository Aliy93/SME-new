'use client';

import { useLendingAction, useLendingData, useLendingPage, type LendingQuery } from './lending-api';

/** Applications and disbursements (component → hook → /api/lending/applications, /disbursements). */

const seg = encodeURIComponent;

export const useApplications = (query: LendingQuery) =>
  useLendingPage<'GET /lending/applications'>('/applications', query);

export const useApplication = (id: string) =>
  useLendingData<'GET /lending/applications/{id}'>(`/applications/${seg(id)}`);

export const useApproveApplication = () =>
  useLendingAction<
    'POST /lending/applications/{id}/approve',
    { id: string; amount?: string; note?: string }
  >(({ id, amount, note }) => ({
    path: `/applications/${seg(id)}/approve`,
    body: { amount: amount || null, note: note || null },
  }));

export const useRejectApplication = () =>
  useLendingAction<'POST /lending/applications/{id}/reject', { id: string; reason: string }>(
    ({ id, reason }) => ({ path: `/applications/${seg(id)}/reject`, body: { reason } }),
  );

export const useDisbursements = (query: LendingQuery) =>
  useLendingPage<'GET /lending/disbursements'>('/disbursements', query);

export const useDisbursementCounts = () =>
  useLendingData<'GET /lending/disbursements/counts'>('/disbursements/counts');

export const useProcessDisbursementQueue = () =>
  useLendingAction<'POST /lending/disbursements/process-queue'>(() => ({
    path: '/disbursements/process-queue',
  }));

export const useRequestPayoutReversal = () =>
  useLendingAction<
    'POST /lending/loans/{id}/reverse-payout',
    { id: string; reference: string; reason: string }
  >(({ id, reference, reason }) => ({
    path: `/loans/${seg(id)}/reverse-payout`,
    body: { reference, reason },
  }));

export const useResolveDisbursement = () =>
  useLendingAction<
    'POST /lending/disbursements/{id}/resolve',
    { id: string; resolution: string; reference?: string; note: string }
  >(({ id, resolution, reference, note }) => ({
    path: `/disbursements/${seg(id)}/resolve`,
    body: { resolution, note, ...(reference ? { reference } : {}) },
  }));
