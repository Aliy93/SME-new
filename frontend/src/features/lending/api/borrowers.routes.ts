import { lp } from '../permissions';
import { staffFileRoute, staffRoute } from './lending-route';

/**
 * Borrowers and their documents → NestJS /lending/borrowers, /lending/documents.
 */

export const listBorrowers = staffRoute('GET /lending/borrowers', lp('borrowers', 'read'), {
  query: ['q', 'npl', 'status', 'page', 'pageSize'],
});
export const getBorrower = staffRoute('GET /lending/borrowers/{id}', lp('borrowers', 'read'));
export const setBorrowerStatus = staffRoute(
  'PATCH /lending/borrowers/{id}/status',
  lp('borrowers', 'update'),
);
export const setBorrowerBranch = staffRoute(
  'PUT /lending/borrowers/{id}/branch',
  lp('borrowers', 'update'),
);
export const requestPhoneChange = staffRoute(
  'POST /lending/borrowers/{id}/phone-change',
  lp('borrowers', 'update'),
);
export const listBorrowerDocuments = staffRoute('GET /lending/documents', lp('documents', 'read'), {
  query: ['status', 'owner', 'q', 'page', 'pageSize'],
});
export const getBorrowerDocument = staffRoute(
  'GET /lending/documents/{id}',
  lp('documents', 'read'),
);
export const borrowerDocumentFile = staffFileRoute(
  'GET /lending/documents/{id}/file',
  lp('documents', 'read'),
);
export const decideBorrowerDocument = staffRoute(
  'POST /lending/documents/{id}/decision',
  lp('documents', 'approve'),
);
