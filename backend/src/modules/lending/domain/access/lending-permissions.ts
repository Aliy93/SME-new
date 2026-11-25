import type { PermissionAction } from '../types.js';

/**
 * The lending console's areas. Each area × action is one AppCore permission
 * code, `lending.<area>:<action>` (e.g. `lending.loans:update`), granted on
 * AppCore's Roles page. The codes are the ones SME roles were migrated to.
 */
export const LENDING_AREAS = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'applications', label: 'Applications' },
  { key: 'loans', label: 'Loans' },
  { key: 'disbursements', label: 'Disbursements' },
  { key: 'repayments', label: 'Repayments' },
  { key: 'borrowers', label: 'Borrowers' },
  { key: 'documents', label: 'Documents' },
  { key: 'notifications', label: 'Notifications' },
  { key: 'notifications.templates', label: 'Notifications › Templates' },
  { key: 'notifications.logs', label: 'Notifications › Delivery log' },
  { key: 'notifications.campaigns', label: 'Notifications › Campaigns' },
  { key: 'providers', label: 'Providers' },
  { key: 'products', label: 'Products' },
  { key: 'credit-scoring', label: 'Credit Scoring' },
  { key: 'document-types', label: 'Document Types' },
  { key: 'taxes', label: 'Taxes' },
  { key: 'accounting', label: 'Accounting' },
  { key: 'reports', label: 'Reports' },
  { key: 'approvals', label: 'Approvals' },
  { key: 'settings', label: 'Settings' },
] as const;

export type LendingArea = (typeof LENDING_AREAS)[number]['key'];

/** The permission code for an action in a lending area. */
export const lp = (area: LendingArea, action: PermissionAction): string =>
  `lending.${area}:${action}`;

/**
 * What a checker of a lending change needs besides AppCore's approvals:approve:
 * the lending approvals right and the approve right of the area changed.
 */
export const lendingCheckers = (area: LendingArea): string[] => [
  lp('approvals', 'approve'),
  lp(area, 'approve'),
];
