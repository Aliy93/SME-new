'use client';

import { useLendingAction, useLendingData } from '../hooks/lending-api';

/**
 * The borrower app's data (component → hook → /api/app → NestJS /lending/app).
 * The borrower is whoever the sealed cookie names; nothing here carries a
 * borrower id.
 */

const seg = encodeURIComponent;
const B = { borrower: true } as const;

export const useBranding = () =>
  useLendingData<'GET /lending/app/branding'>('/branding', undefined, {
    ...B,
    staleTime: 10 * 60_000,
  });
export const useMe = () => useLendingData<'GET /lending/app/me'>('/me', undefined, B);
export const useHome = () => useLendingData<'GET /lending/app/home'>('/home', undefined, B);

/**
 * The lenders as the home screen has them (colour, icon), from the cache the
 * app's frame fills: no request of its own. Empty until /home has loaded.
 */
export function useKnownLenders() {
  const home = useLendingData<'GET /lending/app/home'>('/home', undefined, {
    ...B,
    enabled: false,
  });
  return home.data?.providers ?? [];
}
export const useProfile = () =>
  useLendingData<'GET /lending/app/profile'>('/profile', undefined, B);
/** While the bank's records are being read, the answer is asked for again this often. */
export const BANK_CHECK_INTERVAL_MS = 5_000;
/** While a wallet payment waits on a loan (one this device is not watching), the loan is read again this often. */
export const PENDING_PAYMENT_CHECK_MS = 5_000;
export const isBankChecking = (answer: { reasonCode?: string } | null | undefined): boolean =>
  answer?.reasonCode === 'BANK_CHECKING';

export const useProviderCredit = (providerId: string) =>
  useLendingData<'GET /lending/app/providers/{id}/credit'>(
    `/providers/${seg(providerId)}/credit`,
    undefined,
    {
      ...B,
      enabled: !!providerId,
      staleTime: 60_000,
      refetchInterval: (data) =>
        (data as { offers?: Array<{ reasonCode: string }> } | undefined)?.offers?.some(
          isBankChecking,
        )
          ? BANK_CHECK_INTERVAL_MS
          : false,
    },
  );
export const useEligibility = (productId: string) =>
  useLendingData<'GET /lending/app/products/{id}/eligibility'>(
    `/products/${seg(productId)}/eligibility`,
    undefined,
    {
      ...B,
      refetchInterval: (data) =>
        isBankChecking(data as { reasonCode?: string } | undefined)
          ? BANK_CHECK_INTERVAL_MS
          : false,
    },
  );
export const useBorrowerLoans = () =>
  useLendingData<'GET /lending/app/loans'>('/loans', undefined, B);
export const useBorrowerLoan = (id: string) =>
  useLendingData<'GET /lending/app/loans/{id}'>(`/loans/${seg(id)}`, undefined, {
    ...B,
    refetchInterval: (data) =>
      (data as { pendingPayment?: unknown } | undefined)?.pendingPayment
        ? PENDING_PAYMENT_CHECK_MS
        : false,
  });
export const useBorrowerApplications = () =>
  useLendingData<'GET /lending/app/applications'>('/applications', undefined, B);
export const useBorrowerApplication = (id: string) =>
  useLendingData<'GET /lending/app/applications/{id}'>(`/applications/${seg(id)}`, undefined, B);
export const useBorrowerDocumentList = () =>
  useLendingData<'GET /lending/app/documents'>('/documents', undefined, B);
export const useBorrowerAccounts = () =>
  useLendingData<'GET /lending/app/accounts'>('/accounts', undefined, B);
/**
 * A wallet payment while it waits for the customer's PIN: polled every two
 * seconds until it is confirmed or `until` (ms since epoch) passes. A reported
 * failure is polled on too: a confirmation can still overtake it.
 */
/** The wallet payment in flight, as the server keeps it: read when the app loads, to pick the wait back up. */
export const usePendingPayment = () =>
  useLendingData<'GET /lending/app/payments/pending'>('/payments/pending', undefined, {
    ...B,
    background: true,
  });

/** One loan, read once (no polling): what a resumed payment goes to. */
export const useLoanOnce = (id: string | null) =>
  useLendingData<'GET /lending/app/loans/{id}'>(`/loans/${seg(id ?? '')}`, undefined, {
    ...B,
    enabled: !!id,
    background: true,
  });

export const usePaymentStatus = (transactionId: string | null, until = Number.POSITIVE_INFINITY) =>
  useLendingData<'GET /lending/app/payments/{transactionId}'>(
    `/payments/${seg(transactionId ?? '')}`,
    undefined,
    {
      ...B,
      enabled: !!transactionId,
      refetchInterval: (data) => {
        if ((data as { status?: string } | undefined)?.status === 'COMPLETED') return false;
        return Date.now() < until ? 2_000 : false;
      },
      background: true,
    },
  );

export const useConnect = () =>
  useLendingAction<'POST /lending/app/auth/connect', { superAppToken: string }>(
    (body) => ({ path: '/auth/connect', body }),
    B,
  );
export const useTestLogin = () =>
  useLendingAction<'POST /lending/app/auth/test-login', { phone: string; fullName?: string }>(
    (body) => ({ path: '/auth/test-login', body }),
    B,
  );
export const useLogout = () =>
  useLendingAction<'POST /lending/app/auth/logout'>(() => ({ path: '/auth/logout' }), B);
export const useOffersChoice = () =>
  useLendingAction<'POST /lending/app/offers', boolean>(
    (accepts) => ({ path: '/offers', body: { accepts } }),
    B,
  );
export const useQuote = () =>
  useLendingAction<'POST /lending/app/products/{id}/quote', { productId: string; amount: string }>(
    ({ productId, amount }) => ({ path: `/products/${seg(productId)}/quote`, body: { amount } }),
    { ...B, invalidates: false },
  );
export const useApply = () =>
  useLendingAction<
    'POST /lending/app/applications',
    { productId: string; amount: string; accountNumber: string; acceptedTermsId: string | null }
  >((body) => ({ path: '/applications', body }), B);
export const useCancelApplication = () =>
  useLendingAction<'POST /lending/app/applications/{id}/withdraw', string>(
    (id) => ({ path: `/applications/${seg(id)}/withdraw` }),
    B,
  );
export const useRepay = () =>
  useLendingAction<'POST /lending/app/loans/{id}/repay', { loanId: string; amount: string }>(
    ({ loanId, amount }) => ({ path: `/loans/${seg(loanId)}/repay`, body: { amount } }),
    B,
  );
export const useSubmitDocument = () =>
  useLendingAction<
    'POST /lending/app/documents',
    {
      documentTypeId: string;
      /** A file sent in pieces (send-in-pieces.ts). */
      uploadId?: string | null;
      value?: string | null;
      expiresOn?: string | null;
    }
  >((body) => ({ path: '/documents', body }), B);
/**
 * Chooses the account in use: loans are paid into it and the limit comes from
 * its bank records (worked out again: the app shows "checking" meanwhile).
 */
export const useChooseAccount = () =>
  useLendingAction<'POST /lending/app/accounts/chosen', string>(
    (accountNumber) => ({ path: '/accounts/chosen', body: { accountNumber } }),
    B,
  );
export const useRefreshAccounts = () =>
  useLendingAction<'POST /lending/app/accounts/refresh'>(() => ({ path: '/accounts/refresh' }), B);
