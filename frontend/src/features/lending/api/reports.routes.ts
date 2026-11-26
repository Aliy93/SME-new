import { lp } from '../permissions';
import { staffFileRoute, staffRoute } from './lending-route';

/**
 * The console dashboard and the reports → NestJS /lending/dashboard, /lending/reports.
 * `unit` narrows a report to one branch or district (BRANCH:code, DISTRICT:code).
 */

const SLOW = 60_000;
const RANGE = ['providerId', 'unit', 'from', 'to'] as const;
const PAGE = ['q', 'sort', 'page', 'pageSize'] as const;

export const lendingDashboard = staffRoute('GET /lending/dashboard', lp('dashboard', 'read'), {
  query: ['providerId'],
  timeoutMs: SLOW,
});
export const reportOptions = staffRoute('GET /lending/reports/options', lp('reports', 'read'), {
  query: ['locale'],
});
export const reportSummary = staffRoute('GET /lending/reports/summary', lp('reports', 'read'), {
  query: RANGE,
  timeoutMs: SLOW,
});
export const reportOverview = staffRoute('GET /lending/reports/overview', lp('reports', 'read'), {
  query: RANGE,
  timeoutMs: SLOW,
});
export const reportLoans = staffRoute('GET /lending/reports/loans', lp('reports', 'read'), {
  query: [...RANGE, ...PAGE, 'standing'],
  timeoutMs: SLOW,
});
export const reportDisbursements = staffRoute(
  'GET /lending/reports/disbursements',
  lp('reports', 'read'),
  { query: [...RANGE, ...PAGE, 'outcome'], timeoutMs: SLOW },
);
export const reportRepayments = staffRoute(
  'GET /lending/reports/repayments',
  lp('reports', 'read'),
  {
    query: [...RANGE, ...PAGE, 'channel', 'status'],
    timeoutMs: SLOW,
  },
);
export const reportPortfolio = staffRoute('GET /lending/reports/portfolio', lp('reports', 'read'), {
  query: ['providerId', 'unit'],
  timeoutMs: SLOW,
});
export const reportAging = staffRoute('GET /lending/reports/aging', lp('reports', 'read'), {
  query: ['providerId', 'unit', 'class', 'q'],
  timeoutMs: SLOW,
});
export const reportBorrowerAging = staffRoute(
  'GET /lending/reports/borrower-aging',
  lp('reports', 'read'),
  { query: ['providerId', 'unit', 'class', 'q', 'page', 'pageSize'], timeoutMs: SLOW },
);
export const reportCollections = staffRoute(
  'GET /lending/reports/collections',
  lp('reports', 'read'),
  { query: RANGE, timeoutMs: SLOW },
);
export const reportIncome = staffRoute('GET /lending/reports/income', lp('reports', 'read'), {
  query: ['providerId', 'from', 'to'],
  timeoutMs: SLOW,
});
export const reportFundUtilization = staffRoute(
  'GET /lending/reports/fund-utilization',
  lp('reports', 'read'),
  { query: ['providerId', 'from', 'to'], timeoutMs: SLOW },
);
export const reportRegulatory = staffRoute(
  'GET /lending/reports/regulatory',
  lp('reports', 'read'),
  { query: [...RANGE, 'q', 'page', 'pageSize'], timeoutMs: SLOW },
);
export const reportProducts = staffRoute('GET /lending/reports/products', lp('reports', 'read'), {
  query: ['providerId', 'unit'],
  timeoutMs: SLOW,
});
export const exportReport = staffFileRoute('GET /lending/reports/export', lp('reports', 'read'), {
  query: [
    'report',
    'format',
    ...RANGE,
    'class',
    'q',
    'standing',
    'outcome',
    'channel',
    'status',
    'sort',
  ],
  timeoutMs: 120_000,
});
export const exportWorkbook = staffFileRoute(
  'GET /lending/reports/workbook',
  lp('reports', 'read'),
  {
    query: ['reports', ...RANGE, 'q'],
    timeoutMs: 180_000,
  },
);
