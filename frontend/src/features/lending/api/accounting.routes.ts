import { lp } from '../permissions';
import { staffFileRoute, staffRoute } from './lending-route';

/**
 * Each provider's books → NestJS /lending/accounting.
 */

export const accountingProviders = staffRoute(
  'GET /lending/accounting/providers',
  lp('accounting', 'read'),
);
export const accountingOverview = staffRoute(
  'GET /lending/accounting/overview',
  lp('accounting', 'read'),
  { query: ['providerId'] },
);
export const listLedgerAccounts = staffRoute(
  'GET /lending/accounting/accounts',
  lp('accounting', 'read'),
  { query: ['providerId'] },
);
export const listJournals = staffRoute(
  'GET /lending/accounting/journals',
  lp('accounting', 'read'),
  { query: ['providerId', 'type', 'from', 'to', 'page', 'pageSize'] },
);
export const trialBalance = staffRoute(
  'GET /lending/accounting/trial-balance',
  lp('accounting', 'read'),
  { query: ['providerId', 'asOf'] },
);
export const exportTrialBalance = staffFileRoute(
  'GET /lending/accounting/trial-balance/export',
  lp('accounting', 'read'),
  { query: ['providerId', 'asOf', 'format'] },
);
export const ledgerVerification = staffRoute(
  'GET /lending/accounting/verification',
  lp('accounting', 'read'),
  { query: ['providerId'] },
);
export const accountLedger = staffRoute(
  'GET /lending/accounting/accounts/{id}/ledger',
  lp('accounting', 'read'),
  { query: ['from', 'to'] },
);
export const exportAccountLedger = staffFileRoute(
  'GET /lending/accounting/accounts/{id}/ledger/export',
  lp('accounting', 'read'),
  { query: ['from', 'to', 'format'] },
);
export const collectionPositions = staffRoute(
  'GET /lending/accounting/transfers/positions',
  lp('accounting', 'read'),
  { query: ['providerId'] },
);
export const listCollectionTransfers = staffRoute(
  'GET /lending/accounting/transfers',
  lp('accounting', 'read'),
  { query: ['providerId', 'component', 'status', 'from', 'to', 'page', 'pageSize'] },
);
export const exportCollectionTransfers = staffFileRoute(
  'GET /lending/accounting/transfers/export',
  lp('accounting', 'read'),
  { query: ['providerId', 'component', 'status', 'from', 'to', 'format'], timeoutMs: 60_000 },
);
export const requestCollectionTransfer = staffRoute(
  'POST /lending/accounting/transfers',
  lp('accounting', 'create'),
);
export const reverseCollectionTransfer = staffRoute(
  'POST /lending/accounting/transfers/{id}/reverse',
  lp('accounting', 'create'),
);
export const requestCapitalPosting = staffRoute(
  'POST /lending/accounting/capital',
  lp('accounting', 'create'),
);
export const requestTaxRemittance = staffRoute(
  'POST /lending/accounting/tax-remittances',
  lp('accounting', 'create'),
);
export const runAccruals = staffRoute(
  'POST /lending/accounting/accruals',
  lp('accounting', 'update'),
  { timeoutMs: 300_000 },
);
