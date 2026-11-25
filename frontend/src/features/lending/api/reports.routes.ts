import { lp } from '../permissions';
import { staffFileRoute, staffRoute } from './lending-route';

/**
 * The console dashboard and the reports → NestJS /lending/dashboard, /lending/reports.
 */

export const lendingDashboard = staffRoute('GET /lending/dashboard', lp('dashboard', 'read'), {
  query: ['providerId'],
  timeoutMs: 60_000,
});
export const reportProviders = staffRoute('GET /lending/reports/providers', lp('reports', 'read'));
export const reportOverview = staffRoute('GET /lending/reports/overview', lp('reports', 'read'), {
  query: ['providerId', 'from', 'to'],
  timeoutMs: 60_000,
});
export const reportPortfolio = staffRoute('GET /lending/reports/portfolio', lp('reports', 'read'), {
  query: ['providerId'],
  timeoutMs: 60_000,
});
export const reportAging = staffRoute('GET /lending/reports/aging', lp('reports', 'read'), {
  query: ['providerId', 'class', 'q'],
  timeoutMs: 60_000,
});
export const reportBorrowerAging = staffRoute(
  'GET /lending/reports/borrower-aging',
  lp('reports', 'read'),
  { query: ['providerId', 'class', 'q', 'page', 'pageSize'], timeoutMs: 60_000 },
);
export const reportCollections = staffRoute(
  'GET /lending/reports/collections',
  lp('reports', 'read'),
  { query: ['providerId', 'from', 'to'], timeoutMs: 60_000 },
);
export const reportIncome = staffRoute('GET /lending/reports/income', lp('reports', 'read'), {
  query: ['providerId', 'from', 'to'],
  timeoutMs: 60_000,
});
export const reportDisbursements = staffRoute(
  'GET /lending/reports/disbursements',
  lp('reports', 'read'),
  { query: ['providerId', 'from', 'to'], timeoutMs: 60_000 },
);
export const reportFundUtilization = staffRoute(
  'GET /lending/reports/fund-utilization',
  lp('reports', 'read'),
  { query: ['providerId', 'from', 'to'], timeoutMs: 60_000 },
);
export const reportRegulatory = staffRoute(
  'GET /lending/reports/regulatory',
  lp('reports', 'read'),
  { query: ['providerId', 'from', 'to', 'q', 'page', 'pageSize'], timeoutMs: 60_000 },
);
export const reportProducts = staffRoute('GET /lending/reports/products', lp('reports', 'read'), {
  query: ['providerId'],
  timeoutMs: 60_000,
});
export const exportReport = staffFileRoute('GET /lending/reports/export', lp('reports', 'read'), {
  query: ['report', 'format', 'providerId', 'from', 'to', 'class', 'q'],
  timeoutMs: 120_000,
});
