/**
 * Lending permission codes, as AppCore's Roles page grants them:
 * `lending.<area>:<action>` (e.g. `lending.loans:update`).
 */
export type LendingArea =
  | 'dashboard'
  | 'applications'
  | 'loans'
  | 'disbursements'
  | 'repayments'
  | 'borrowers'
  | 'documents'
  | 'notifications'
  | 'notifications.templates'
  | 'notifications.logs'
  | 'notifications.campaigns'
  | 'providers'
  | 'products'
  | 'credit-scoring'
  | 'document-types'
  | 'taxes'
  | 'accounting'
  | 'reports'
  | 'approvals'
  | 'settings';

export type LendingAction = 'read' | 'create' | 'update' | 'delete' | 'approve';

export const lp = (area: LendingArea, action: LendingAction): string => `lending.${area}:${action}`;
