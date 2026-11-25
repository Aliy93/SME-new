'use client';

import { useLendingAction, useLendingData, useLendingPage, type LendingQuery } from './lending-api';

/** Each provider's books (component → hook → /api/lending/accounting). */

const seg = encodeURIComponent;

export const useAccountingProviders = () =>
  useLendingData<'GET /lending/accounting/providers'>('/accounting/providers');
export const useAccountingOverview = (providerId: string) =>
  useLendingData<'GET /lending/accounting/overview'>(
    '/accounting/overview',
    { providerId },
    { enabled: !!providerId },
  );
export const useLedgerAccounts = (providerId: string) =>
  useLendingData<'GET /lending/accounting/accounts'>(
    '/accounting/accounts',
    { providerId },
    { enabled: !!providerId },
  );
export const useJournals = (query: LendingQuery & { providerId: string }) =>
  useLendingPage<'GET /lending/accounting/journals'>('/accounting/journals', query, {
    enabled: !!query.providerId,
  });
export const useTrialBalance = (providerId: string, asOf: string) =>
  useLendingData<'GET /lending/accounting/trial-balance'>(
    '/accounting/trial-balance',
    { providerId, asOf },
    {
      enabled: !!providerId,
    },
  );
export const useLedgerVerification = (providerId: string) =>
  useLendingData<'GET /lending/accounting/verification'>(
    '/accounting/verification',
    { providerId },
    {
      enabled: !!providerId,
    },
  );
export const useAccountLedger = (id: string, query: LendingQuery) =>
  useLendingData<'GET /lending/accounting/accounts/{id}/ledger'>(
    `/accounting/accounts/${seg(id)}/ledger`,
    query,
  );

export const useCollectionPositions = (providerId: string) =>
  useLendingData<'GET /lending/accounting/transfers/positions'>(
    '/accounting/transfers/positions',
    { providerId },
    { enabled: !!providerId },
  );
export const useCollectionTransfers = (query: LendingQuery & { providerId: string }) =>
  useLendingPage<'GET /lending/accounting/transfers'>('/accounting/transfers', query, {
    enabled: !!query.providerId,
  });
export const useRequestCollectionTransfer = () =>
  useLendingAction<
    'POST /lending/accounting/transfers',
    {
      providerId: string;
      component: 'INTEREST' | 'FEE' | 'PENALTY' | 'TAX';
      amount: string;
      reference: string;
      fromAccount: string;
      toAccount: string;
      transferredOn: string;
      note?: string;
    }
  >((body) => ({ path: '/accounting/transfers', body }));
export const useReverseCollectionTransfer = () =>
  useLendingAction<
    'POST /lending/accounting/transfers/{id}/reverse',
    { id: string; reason: string }
  >(({ id, reason }) => ({ path: `/accounting/transfers/${seg(id)}/reverse`, body: { reason } }));

export const useRequestCapital = () =>
  useLendingAction<
    'POST /lending/accounting/capital',
    {
      providerId: string;
      direction: 'INJECT' | 'WITHDRAW';
      amount: string;
      reference: string;
      note?: string;
    }
  >((body) => ({ path: '/accounting/capital', body }));

export const useRequestTaxRemittance = () =>
  useLendingAction<
    'POST /lending/accounting/tax-remittances',
    { providerId: string; amount: string; reference: string }
  >((body) => ({ path: '/accounting/tax-remittances', body }));

export const useRunAccruals = () =>
  useLendingAction<'POST /lending/accounting/accruals'>(() => ({ path: '/accounting/accruals' }));
