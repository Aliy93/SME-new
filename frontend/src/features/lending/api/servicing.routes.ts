import { lp } from '../permissions';
import { staffFileRoute, staffRoute } from './lending-route';

/**
 * Loans and repayments → NestJS /lending/loans, /lending/repayments.
 */

export const listLoans = staffRoute('GET /lending/loans', lp('loans', 'read'), {
  query: ['status', 'providerId', 'borrowerId', 'overdue', 'q', 'page', 'pageSize'],
});
export const getLoan = staffRoute('GET /lending/loans/{id}', lp('loans', 'read'));
export const requestManualRepayment = staffRoute(
  'POST /lending/loans/{id}/repayments',
  lp('repayments', 'create'),
);
export const getPaymentDate = staffRoute(
  'GET /lending/loans/{id}/payment-date',
  lp('repayments', 'create'),
  { query: ['date'] },
);
export const uploadRepaymentReceipt = staffRoute(
  'POST /lending/loans/{id}/repayment-evidence',
  lp('repayments', 'create'),
  { timeoutMs: 60_000 },
);
export const repaymentReceiptFile = staffFileRoute(
  'GET /lending/repayment-evidence/{id}',
  lp('repayments', 'read'),
);
export const listUnbookedPayments = staffRoute(
  'GET /lending/payments/unbooked',
  lp('repayments', 'read'),
  { query: ['status', 'q', 'page', 'pageSize'] },
);
export const requestSettlement = staffRoute(
  'POST /lending/payments/{id}/settle',
  lp('repayments', 'create'),
);
export const requestWriteOff = staffRoute(
  'POST /lending/loans/{id}/write-off',
  lp('loans', 'update'),
);
export const requestRefund = staffRoute('POST /lending/loans/{id}/refund', lp('loans', 'update'));
export const listRepayments = staffRoute('GET /lending/repayments', lp('repayments', 'read'), {
  query: ['channel', 'status', 'from', 'to', 'page', 'pageSize'],
});
export const repaymentTotals = staffRoute(
  'GET /lending/repayments/totals',
  lp('repayments', 'read'),
  { query: ['from', 'to'] },
);
export const requestRepaymentReversal = staffRoute(
  'POST /lending/repayments/{id}/reverse',
  lp('repayments', 'update'),
);
