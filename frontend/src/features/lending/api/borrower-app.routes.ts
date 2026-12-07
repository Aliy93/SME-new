import { borrowerRoute } from './lending-route';

/**
 * The borrower app → NestJS /lending/app. No staff session: the borrower is
 * whoever the sealed cookie names, and the backend scopes everything to them.
 */

export const borrowerBranding = borrowerRoute('GET /lending/app/branding');
export const borrowerConnect = borrowerRoute('POST /lending/app/auth/connect');
export const borrowerTestLogin = borrowerRoute('POST /lending/app/auth/test-login');
export const borrowerLogout = borrowerRoute('POST /lending/app/auth/logout');
// The app's changes go as POST: bank proxies and some super-app containers drop
// PUT and DELETE. The PUT and DELETE forms stay for app copies already open.
export const borrowerOffersChoice = borrowerRoute('POST /lending/app/offers');
export const borrowerOffersChoiceByPut = borrowerRoute('PUT /lending/app/offers');
export const borrowerMe = borrowerRoute('GET /lending/app/me');
export const borrowerHome = borrowerRoute('GET /lending/app/home');
export const borrowerProfile = borrowerRoute('GET /lending/app/profile');
export const borrowerProducts = borrowerRoute('GET /lending/app/products');
export const borrowerEligibility = borrowerRoute('GET /lending/app/products/{id}/eligibility');
export const borrowerQuote = borrowerRoute('POST /lending/app/products/{id}/quote');
export const borrowerProviderCredit = borrowerRoute('GET /lending/app/providers/{id}/credit');
export const borrowerApplications = borrowerRoute('GET /lending/app/applications');
export const borrowerApply = borrowerRoute('POST /lending/app/applications', { timeoutMs: 60_000 });
export const borrowerApplication = borrowerRoute('GET /lending/app/applications/{id}');
export const borrowerCancelApplication = borrowerRoute(
  'POST /lending/app/applications/{id}/withdraw',
);
export const borrowerCancelApplicationByDelete = borrowerRoute(
  'DELETE /lending/app/applications/{id}',
);
export const borrowerLoans = borrowerRoute('GET /lending/app/loans');
export const borrowerLoan = borrowerRoute('GET /lending/app/loans/{id}');
export const borrowerRepay = borrowerRoute('POST /lending/app/loans/{id}/repay', {
  timeoutMs: 60_000,
});
export const borrowerPayment = borrowerRoute('GET /lending/app/payments/{transactionId}');
export const borrowerPendingPayment = borrowerRoute('GET /lending/app/payments/pending');
export const borrowerDocuments = borrowerRoute('GET /lending/app/documents');
export const borrowerSubmitDocument = borrowerRoute('POST /lending/app/documents', {
  timeoutMs: 60_000,
});
// A file goes in pieces small enough for any network on the way (see send-in-pieces.ts).
export const borrowerStartUpload = borrowerRoute('POST /lending/app/uploads');
export const borrowerUploadPart = borrowerRoute('POST /lending/app/uploads/{id}/parts');
export const borrowerAccounts = borrowerRoute('GET /lending/app/accounts');
export const borrowerRefreshAccounts = borrowerRoute('POST /lending/app/accounts/refresh');
export const borrowerChooseAccount = borrowerRoute('POST /lending/app/accounts/chosen');
export const borrowerChooseAccountByPut = borrowerRoute('PUT /lending/app/accounts/chosen');
