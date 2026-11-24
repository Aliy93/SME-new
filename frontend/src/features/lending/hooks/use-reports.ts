'use client';

import { useLendingData, useLendingPage, type LendingQuery } from './lending-api';

/** The console dashboard and reports (component → hook → /api/lending/dashboard, /reports). */

const SLOW = { staleTime: 60_000 } as const;

export const useLendingDashboard = (providerId: string) =>
  useLendingData<'GET /lending/dashboard'>('/dashboard', { providerId }, SLOW);
export const useReportProviders = () =>
  useLendingData<'GET /lending/reports/providers'>('/reports/providers');
export const useReportOverview = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/overview'>('/reports/overview', q, SLOW);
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
export const useReportDisbursements = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/disbursements'>('/reports/disbursements', q, SLOW);
export const useReportFundUtilization = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/fund-utilization'>('/reports/fund-utilization', q, SLOW);
export const useReportRegulatory = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/regulatory'>('/reports/regulatory', q, SLOW);
export const useReportProducts = (q: LendingQuery) =>
  useLendingData<'GET /lending/reports/products'>('/reports/products', q, SLOW);
