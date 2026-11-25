/**
 * Who may ask the approvals module what (the backend decides; these mirror
 * approvals.controller.ts and approval.use-cases.ts, so that a screen does not
 * ask for what it would be refused).
 */
export const APPROVAL_POLICY_READERS = [
  'approvals:read',
  'approvals:approve',
  'compliance:read',
  'users:create',
  'users:update',
  'users:delete',
  'roles:read',
  'reference-data:manage',
  'settings:read',
] as const;

const PENDING_BADGES: Readonly<Record<string, readonly string[]>> = {
  User: ['users:update', 'users:delete'],
  Role: ['roles:read'],
  ReferenceDataItem: ['reference-data:read', 'reference-data:manage'],
};

export const pendingBadgeReaders = (resourceType: string): readonly string[] => [
  'approvals:read',
  ...(PENDING_BADGES[resourceType] ?? []),
];
