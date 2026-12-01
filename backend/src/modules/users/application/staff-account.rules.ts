import type { Principal } from '#core/application/security/principal.js';
import { ForbiddenError } from '#core/domain/errors/app-error.js';
import type { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { grantsUnscoped, parsePermission } from '#modules/authorization/domain/permission.js';
import type { User, UserStatus } from '../domain/user.entity.js';
import { userResource } from './user-resource.js';

/**
 * Who may manage whose account.
 *
 * An account's e-mail address, roles and password are its powers: whoever sets
 * them can sign in as that person. So nobody manages an account that holds a
 * permission they do not hold themselves, and only a Super Admin manages a
 * Super Admin. Taking access away (locking, disabling, deleting) hands nothing
 * over: it is refused only on a Super Admin's account, so an administrator can
 * still contain a compromised one at once. Unlocking and signing someone out
 * stay open to everyone who may update users.
 */

export const isSuperUser = (principal: Principal): boolean => principal.permissions.includes('*');

/** Does someone holding `held` already have what `permission` gives? */
function covers(held: string, permission: string): boolean {
  if (grantsUnscoped(held, permission)) return true;
  const wanted = parsePermission(permission);
  // A permission over everything is only covered by one over everything.
  if (!wanted?.scope) return false;
  const holder = parsePermission(held);
  return (
    holder?.resource === wanted.resource &&
    (holder.action === wanted.action || holder.action === '*')
  );
}

/** What the account holds and the principal does not. */
export function permissionsBeyond(principal: Principal, user: User): string[] {
  if (isSuperUser(principal)) return [];
  return user.permissions.filter(
    (permission) => !principal.permissions.some((held) => covers(held, permission)),
  );
}

const SUPER_ADMIN_ONLY = 'Only a Super Admin can manage a Super Admin account.';

function refuse(
  authz: AuthorizationService,
  principal: Principal,
  user: User,
  permission: string,
): never {
  authz.recordDenial(principal, permission, userResource(user));
  throw new ForbiddenError(
    user.permissions.includes('*')
      ? SUPER_ADMIN_ONLY
      : 'You cannot manage an account with permissions you do not hold.',
    { rule: 'PRIVILEGED_ACCOUNT' },
  );
}

/** Editing the account, its roles or its password (audited when refused). */
export function assertManageable(
  authz: AuthorizationService,
  principal: Principal,
  user: User,
  permission: string,
): void {
  if (permissionsBeyond(principal, user).length) refuse(authz, principal, user, permission);
}

/** Taking access away from the account: locking, disabling or deleting it. */
export function assertRestrictable(
  authz: AuthorizationService,
  principal: Principal,
  user: User,
  permission: string,
): void {
  if (user.permissions.includes('*') && !isSuperUser(principal))
    refuse(authz, principal, user, permission);
}

export interface AccountChanges {
  fullName?: string;
  email?: string;
  /** In its stored form (0911223344): the number the account signs in with. */
  phoneNumber?: string;
  branchCode?: string | null;
  status?: UserStatus;
  roles?: string[];
}

export const sameRoles = (a: readonly string[], b: readonly string[]): boolean => {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((code) => right.has(code));
};

/**
 * Do the changes only take access away? True when the status becomes DISABLED,
 * or LOCKED on an account in use, and everything else stays as it is (the
 * console sends the whole form). A disabled account is not "locked": unlocking
 * is open to more people than enabling. The mobile number is compared with the
 * sign-in name: giving an older account its number changes how it signs in.
 */
export function onlyTakesAccessAway(user: User, changes: AccountChanges): boolean {
  const { status } = changes;
  const restricts =
    (status === 'DISABLED' && user.status !== 'DISABLED') ||
    (status === 'LOCKED' && user.status === 'ACTIVE');
  const same = (next: string | null | undefined, current: string | null) =>
    next === undefined || (next?.trim() || null) === (current?.trim() || null);
  return (
    restricts &&
    same(changes.fullName, user.fullName) &&
    same(changes.email?.toLowerCase(), user.email) &&
    same(changes.phoneNumber, user.username) &&
    same(changes.branchCode, user.branchCode) &&
    (changes.roles === undefined || sameRoles(changes.roles, user.roleCodes))
  );
}
