import {
  LENDING_AUDITOR_PERMISSIONS,
  LENDING_BRANCH_MANAGER_PERMISSIONS,
  LENDING_PERMISSION_CATALOGUE,
  LENDING_ROLES,
} from '#modules/lending/domain/access/permission-codes.js';

/**
 * The permission catalogue and the standard roles the framework ships with.
 *
 * Single source of truth for:
 *   • `npm run db:seed`                      development / test databases
 *   • `npm run cli -- permissions:sync`      every environment, including production
 *
 * Codes follow `<resource>:<action>[:<scope>]` (see permission.ts).
 */
export const PERMISSION_CATALOGUE: Record<string, string> = {
  '*': 'Super user — every permission',
  'users:read': 'Read any user',
  'users:read:branch': 'Read users in own branch',
  'users:read:own': 'Read own user record',
  'users:create': 'Create users',
  'users:create:branch': 'Create users in own branch',
  'users:update': 'Update any user',
  'users:update:branch': 'Update users in own branch',
  'users:delete': 'Delete users',
  'users:restore': 'Restore deleted users',
  'users:reset-password': 'Reset passwords of other users',
  'users:assign-roles': 'Give any user any role except Super Administrator',
  'roles:read': 'View roles and the permission catalogue',
  'roles:create': 'Create roles',
  'roles:update': 'Change roles and their permissions',
  'roles:delete': 'Delete roles',
  'audit:read': 'Read the audit trail',
  'approvals:approve': 'Approve or reject changes requested by others (checker)',
  'approvals:read': 'View every approval request',
  'notifications:broadcast': 'Send announcements to users',
  'reference-data:read': 'View reference data lists',
  'reference-data:manage': 'Create and change reference data',
  'compliance:read': 'View security policies, audit integrity and retention',
  'compliance:manage': 'Run data retention and audit anchoring',
  'settings:read': 'View runtime settings (company, formats, mail, documents)',
  'settings:manage': 'Change runtime settings',
  'documents:send': 'E-mail a record as a PDF document',
  // appcore:permissions (feature generator inserts new permissions above this line)
  // Lending console: one code per module and action (lending.<module>:<action>).
  ...LENDING_PERMISSION_CATALOGUE,
};

export interface SystemRoleDefinition {
  name: string;
  description: string;
  permissions: string[];
}

/** Roles created as system roles (`isSystem`): they cannot be renamed or deleted. */
export const SYSTEM_ROLES: Record<string, SystemRoleDefinition> = {
  SUPER_ADMIN: {
    name: 'Super Administrator',
    description: 'Unrestricted access',
    permissions: ['*'],
  },
  ADMIN: {
    name: 'Administrator',
    description: 'Manages users and reviews audit logs',
    permissions: [
      'users:read',
      'users:create',
      'users:update',
      'users:delete',
      'users:restore',
      'users:reset-password',
      'users:assign-roles',
      'roles:read',
      'roles:create',
      'roles:update',
      'roles:delete',
      'audit:read',
      'approvals:approve',
      'notifications:broadcast',
      'reference-data:read',
      'reference-data:manage',
      'compliance:read',
      'settings:read',
      'settings:manage',
      'documents:send',
    ],
  },
  BRANCH_MANAGER: {
    name: 'Branch Manager',
    description: 'Manages users of their own branch, and does the work of a loan officer',
    permissions: [
      'users:read:branch',
      'users:create:branch',
      'users:update:branch',
      ...LENDING_BRANCH_MANAGER_PERMISSIONS,
    ],
  },
  AUDITOR: {
    name: 'Auditor',
    description: 'Read-only oversight',
    permissions: [
      'users:read',
      'roles:read',
      'audit:read',
      'approvals:read',
      'reference-data:read',
      'compliance:read',
      'settings:read',
      ...LENDING_AUDITOR_PERMISSIONS,
    ],
  },
  USER: { name: 'User', description: 'Standard user', permissions: ['users:read:own'] },
  // Lending roles, shaped around segregation of duties (lending/domain/access/role-presets.ts).
  ...Object.fromEntries(
    LENDING_ROLES.map((role) => [
      role.code,
      { name: role.name, description: role.description, permissions: role.permissions },
    ]),
  ),
};
