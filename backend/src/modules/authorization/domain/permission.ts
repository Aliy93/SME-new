/**
 * Permission codes follow `<resource>:<action>[:<scope>]`.
 *
 *   users:read          → read any user              (unscoped / global)
 *   users:read:branch   → read users of own branch   (ABAC scope)
 *   users:read:own      → read only yourself         (ABAC scope)
 *   users:*             → every action on users (unscoped)
 *   *                   → super user
 *
 * Roles bundle permissions (RBAC); scopes are resolved by policies (ABAC).
 */
export interface ParsedPermission {
  resource: string;
  action: string;
  scope: string | null;
}

export function parsePermission(code: string): ParsedPermission | null {
  const parts = code.split(':');
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => p.length === 0)) return null;
  return { resource: parts[0]!, action: parts[1]!, scope: parts[2] ?? null };
}

/** True when `granted` gives UNSCOPED access to `required` (`resource:action`). */
export function grantsUnscoped(granted: string, required: string): boolean {
  if (granted === '*' || granted === required) return true;
  const g = parsePermission(granted);
  const r = parsePermission(required);
  if (!g || !r || g.scope) return false;
  return g.resource === r.resource && g.action === '*';
}

/**
 * Does someone holding `held` already have everything `permission` gives? The
 * same code or a wildcard over it, and for a scoped permission also the
 * unscoped one (users:read covers users:read:own). What is your own lies within
 * any scope you hold, so users:read:branch covers users:read:own too; other
 * scopes cover only themselves (users:read:own does not cover users:read:branch).
 * For the checks that nobody hands out more than they hold.
 */
export function covers(held: string, permission: string): boolean {
  if (grantsUnscoped(held, permission)) return true;
  const wanted = parsePermission(permission);
  const holder = parsePermission(held);
  if (!wanted?.scope || !holder || holder.resource !== wanted.resource) return false;
  if (holder.action !== wanted.action && holder.action !== '*') return false;
  return holder.scope === null || holder.scope === wanted.scope || wanted.scope === 'own';
}

/** Returns the scope if `granted` is a scoped form of `required`, else null. */
export function grantedScope(granted: string, required: string): string | null {
  const g = parsePermission(granted);
  const r = parsePermission(required);
  if (!g || !r || !g.scope) return null;
  return g.resource === r.resource && (g.action === r.action || g.action === '*') ? g.scope : null;
}
