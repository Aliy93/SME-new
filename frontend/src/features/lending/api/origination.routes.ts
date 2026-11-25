import { lp } from '../permissions';
import { staffFileRoute, staffRoute } from './lending-route';

/**
 * Applications, disbursements and the score preview → NestJS /lending/applications, /lending/disbursements.
 */

export const listApplications = staffRoute(
  'GET /lending/applications',
  lp('applications', 'read'),
  { query: ['status', 'q', 'borrowerId', 'page', 'pageSize'] },
);
export const getApplication = staffRoute(
  'GET /lending/applications/{id}',
  lp('applications', 'read'),
);
export const approveApplication = staffRoute(
  'POST /lending/applications/{id}/approve',
  lp('applications', 'approve'),
  { timeoutMs: 60_000 },
);
export const rejectApplication = staffRoute(
  'POST /lending/applications/{id}/reject',
  lp('applications', 'approve'),
);
export const applicationDocumentFile = staffFileRoute(
  'GET /lending/applications/documents/{documentId}/file',
  lp('applications', 'read'),
);
export const listDisbursements = staffRoute(
  'GET /lending/disbursements',
  lp('disbursements', 'read'),
  { query: ['status', 'page', 'pageSize'] },
);
export const disbursementCounts = staffRoute(
  'GET /lending/disbursements/counts',
  lp('disbursements', 'read'),
);
export const requestPayoutReversal = staffRoute(
  'POST /lending/loans/{id}/reverse-payout',
  lp('disbursements', 'update'),
);
export const processDisbursementQueue = staffRoute(
  'POST /lending/disbursements/process-queue',
  lp('disbursements', 'update'),
  { timeoutMs: 120_000 },
);
export const resolveDisbursement = staffRoute(
  'POST /lending/disbursements/{id}/resolve',
  lp('disbursements', 'update'),
);
export const previewScore = staffRoute(
  'POST /lending/credit-scoring/{providerId}/preview',
  lp('credit-scoring', 'read'),
);
