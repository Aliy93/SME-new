import { SUPER_ADMIN_ROLE } from './permissions.js';
import { ROLE_PRESETS } from './role-presets.js';
import { ADMIN_ROUTES, MODULE_KEYS, moduleKeyFor } from './route-permissions.js';
import { PERMISSION_ACTIONS, type PermissionAction, type Permissions } from '../types.js';

/**
 * The lending console's permissions as AppCore permission codes.
 *
 * The console thinks in a matrix — module × (read, create, update, delete,
 * approve) — and every guard in the lending module still asks it that way
 * (`hasPermission(user, 'loans', 'update')`). AppCore stores permissions as
 * codes on roles, so each cell is one code:
 *
 *   loans / update            →  lending.loans:update
 *   notifications.logs / read →  lending.notifications.logs:read
 *
 * Roles are edited on AppCore's Roles page; `matrixFromCodes` turns what a
 * user holds back into the matrix the lending guards read.
 */

export const LENDING_PERMISSION_PREFIX = 'lending.';

export function lendingPermission(moduleKey: string, action: PermissionAction): string {
  return `${LENDING_PERMISSION_PREFIX}${moduleKey}:${action}`;
}

const ACTION_VERBS: Record<PermissionAction, string> = {
  read: 'View',
  create: 'Create in',
  update: 'Change',
  delete: 'Delete in',
  approve: 'Approve changes to',
};

function moduleLabel(key: string): string {
  const [parent, tab] = key.split('.');
  const route = ADMIN_ROUTES.find((r) => moduleKeyFor(r.label) === parent);
  const label = route?.label ?? key;
  const sub = tab ? route?.subModules?.find((s) => s.tab === tab)?.label : undefined;
  return sub ? `${label} › ${sub}` : label;
}

/** Every lending permission code with its description, for the AppCore catalogue. */
export const LENDING_PERMISSION_CATALOGUE: Record<string, string> = Object.fromEntries(
  MODULE_KEYS.flatMap((key) =>
    PERMISSION_ACTIONS.map((action) => [
      lendingPermission(key, action),
      `Lending — ${ACTION_VERBS[action]} ${moduleLabel(key)}`,
    ]),
  ),
);

/** The codes a permission matrix grants. */
export function codesFromMatrix(permissions: Permissions): string[] {
  const codes: string[] = [];
  for (const key of MODULE_KEYS) {
    const actions = permissions[key];
    if (!actions) continue;
    for (const action of PERMISSION_ACTIONS) {
      if (actions[action]) codes.push(lendingPermission(key, action));
    }
  }
  return [...codes, ...appcoreCodesFor(codes)];
}

/**
 * The AppCore rights a lending role needs to use AppCore's own screens for
 * what it already may do: decide approvals in the approval queue, read or
 * change the runtime settings.
 */
const APPCORE_EQUIVALENTS: Record<string, string> = {
  'lending.approvals:approve': 'approvals:approve',
  'lending.approvals:read': 'approvals:read',
  'lending.settings:read': 'settings:read',
  'lending.settings:update': 'settings:manage',
};

export function appcoreCodesFor(codes: readonly string[]): string[] {
  return [...new Set(codes.flatMap((code) => APPCORE_EQUIVALENTS[code] ?? []))];
}

/** True when the codes include AppCore's super-user grant. */
export function isSuperUser(codes: readonly string[]): boolean {
  return codes.includes('*');
}

/**
 * The matrix the lending guards read, from the permission codes a user holds.
 * `lending.loans:*` grants every action on the module.
 */
export function matrixFromCodes(codes: readonly string[]): Permissions {
  const known = new Set(MODULE_KEYS);
  const out: Permissions = {};
  for (const code of codes) {
    if (!code.startsWith(LENDING_PERMISSION_PREFIX)) continue;
    const separator = code.lastIndexOf(':');
    if (separator === -1) continue;
    const key = code.slice(LENDING_PERMISSION_PREFIX.length, separator);
    const action = code.slice(separator + 1);
    if (!known.has(key)) continue;
    const entry = (out[key] ??= {});
    if (action === '*') {
      for (const a of PERMISSION_ACTIONS) entry[a] = true;
    } else if ((PERMISSION_ACTIONS as readonly string[]).includes(action)) {
      entry[action as PermissionAction] = true;
    }
  }
  return out;
}

/** The role name the lending guards treat as unrestricted. */
export function lendingRoleName(codes: readonly string[], roles: readonly string[]): string {
  return isSuperUser(codes) ? SUPER_ADMIN_ROLE : (roles[0] ?? '');
}

export interface LendingRoleDefinition {
  code: string;
  name: string;
  description: string;
  permissions: string[];
}

/**
 * The lending roles a new installation starts with (see role-presets.ts for
 * the segregation of duties behind them), as AppCore role definitions.
 */
export const LENDING_ROLES: LendingRoleDefinition[] = ROLE_PRESETS.filter(
  (preset) => preset.name !== 'Auditor',
).map((preset) => ({
  code: preset.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_'),
  name: preset.name,
  description: preset.description,
  permissions: codesFromMatrix(preset.permissions),
}));

const presetCodes = (name: string): string[] =>
  codesFromMatrix(ROLE_PRESETS.find((preset) => preset.name === name)?.permissions ?? {});

/** What AppCore's Auditor role is given on top: read-only access to every lending module. */
export const LENDING_AUDITOR_PERMISSIONS: string[] = presetCodes('Auditor');

/** What AppCore's Branch Manager role is given on top: the work of a loan officer. */
export const LENDING_BRANCH_MANAGER_PERMISSIONS: string[] = presetCodes('Loan Officer');
