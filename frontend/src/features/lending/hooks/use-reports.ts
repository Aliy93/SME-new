'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLocale } from 'next-intl';
import { apiFetch } from '@/infrastructure/api/api-fetch';
import type { ApiData } from '@/shared/api';
import {
  cleanQuery,
  lendingKeys,
  useLendingData,
  useLendingPage,
  type LendingQuery,
} from './lending-api';

/** The console dashboard and reports (component → hook → /api/lending/dashboard, /reports). */

const SLOW = { staleTime: 60_000 } as const;

/**
 * A report page that carries figures over every page beside its rows
 * (`{ rows, totals, total, page, pageSize }`): the previous page stays on
 * screen while the next one loads.
 */
function useReportPage<T>(path: string, query: LendingQuery) {
  return useQuery({
    queryKey: lendingKeys.of(path, query),
    queryFn: async ({ signal }) =>
      (await apiFetch<T>(`/api/lending${path}`, { query: cleanQuery(query), signal })).data,
    placeholderData: keepPreviousData,
    staleTime: SLOW.staleTime,
  });
}

export const useLendingDashboard = (providerId: string) =>
  useLendingData<'GET /lending/dashboard'>('/dashboard', { providerId }, SLOW);
export const useReportOptions = () =>
  useLendingData<'GET /lending/reports/options'>(
    '/reports/options',
    { locale: useLocale() },
    {
      staleTime: 5 * 60_000,
    },
  );
export const useReportSummary = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/summary'>('/reports/summary', q, SLOW);
export const useReportOverview = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/overview'>('/reports/overview', q, SLOW);
export const useReportLoans = (q: LendingQuery) =>
  useReportPage<ApiData<'GET /lending/reports/loans'>>('/reports/loans', q);
export const useReportDisbursements = (q: LendingQuery) =>
  useReportPage<ApiData<'GET /lending/reports/disbursements'>>('/reports/disbursements', q);
export const useReportRepayments = (q: LendingQuery) =>
  useReportPage<ApiData<'GET /lending/reports/repayments'>>('/reports/repayments', q);
export const useReportPortfolio = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/portfolio'>('/reports/portfolio', q, SLOW);
export const useReportAging = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/aging'>('/reports/aging', q, SLOW);
export const useReportBorrowerAging = (q: LendingQuery) =>
  useLendingPage<'GET /lending/reports/borrower-aging'>('/reports/borrower-aging', q, SLOW);
export const useReportCollections = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/collections'>('/reports/collections', q, SLOW);
export const useReportIncome = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/income'>('/reports/income', q, SLOW);
export const useReportFundUtilization = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/fund-utilization'>('/reports/fund-utilization', q, SLOW);
export const useReportRegulatory = (q: LendingQuery) =>
  useReportPage<ApiData<'GET /lending/reports/regulatory'>>('/reports/regulatory', q);
export const useReportProducts = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/products'>('/reports/products', q, SLOW);
