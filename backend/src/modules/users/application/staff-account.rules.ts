import type { Principal } from '#core/application/security/principal.js';
import { ForbiddenError } from '#core/domain/errors/app-error.js';
import type { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { covers, grantsUnscoped } from '#modules/authorization/domain/permission.js';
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
 *
 * Who works in which role is the exception: an administrator (ASSIGN_ROLES)
 * changes anyone's roles without holding what they grant, except on a Super
 * Admin's account, on their own, and never to Super Admin. The sign-in
 * details of such an account stay out of reach, so a role given is not an
 * account taken, and a second person approves the change (users.update).
 */

/** The right to change the roles of any account but a Super Admin's. */
export const ASSIGN_ROLES = 'users:assign-roles';

export const isSuperUser = (principal: Principal): boolean => principal.permissions.includes('*');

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
  reason = 'You cannot manage an account with permissions you do not hold.',
): never {
  authz.recordDenial(principal, permission, userResource(user));
  throw new ForbiddenError(user.permissions.includes('*') ? SUPER_ADMIN_ONLY : reason, {
    rule: 'PRIVILEGED_ACCOUNT',
  });
}

/** May the principal give this account roles that grant more than they hold themselves? */
export function assignsAnyRole(principal: Principal, user: User): boolean {
  return (
    principal.permissions.some((held) => grantsUnscoped(held, ASSIGN_ROLES)) &&
    user.id !== principal.userId &&
    !user.permissions.includes('*')
  );
}

/** Changing an account: each change by the rule it falls under (audited when refused). */
export function assertUpdatable(
  authz: AuthorizationService,
  principal: Principal,
  user: User,
  changes: AccountChanges,
  permission: string,
): void {
  if (onlyTakesAccessAway(user, changes)) {
    assertRestrictable(authz, principal, user, permission);
    return;
  }
  const anyRole = assignsAnyRole(principal, user);
  if (anyRole && onlyChangesRoles(user, changes)) return;
  if (anyRole && permissionsBeyond(principal, user).length) {
    refuse(
      authz,
      principal,
      user,
      permission,
      'This account has permissions you do not hold. Change its roles on their own, with nothing else in the same request.',
    );
  }
  assertManageable(authz, principal, user, permission);
}

/** Giving an account these roles (audited when refused). */
export function assertAssignable(
  authz: AuthorizationService,
  principal: Principal,
  user: User,
  roles: ReadonlyArray<{ code: string; permissions: readonly string[] }>,
): void {
  const anyRole = assignsAnyRole(principal, user);
  const refused = roles
    .flatMap((role) => role.permissions)
    .some(
      (permission) =>
        !(anyRole && permission !== '*') &&
        !principal.permissions.some((held) => covers(held, permission)),
    );
  if (!refused) return;
  authz.recordDenial(
    principal,
    `assign:${roles.map((role) => role.code).join(',')}`,
    userResource(user),
  );
  throw new ForbiddenError(
    anyRole
      ? 'Only a Super Admin can give the Super Admin role.'
      : 'You cannot assign roles with permissions you do not hold.',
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
  return (
    restricts &&
    sameDetails(user, changes) &&
    (changes.roles === undefined || sameRoles(changes.roles, user.roleCodes))
  );
}

/** Do the changes give the account other roles, and leave everything else as it is? */
export function onlyChangesRoles(user: User, changes: AccountChanges): boolean {
  return (
    changes.roles !== undefined &&
    !sameRoles(changes.roles, user.roleCodes) &&
    (changes.status === undefined || changes.status === user.status) &&
    sameDetails(user, changes)
  );
}

/** Whose account it is, how it signs in and where it sits stay as they are. */
function sameDetails(user: User, changes: AccountChanges): boolean {
  const same = (next: string | null | undefined, current: string | null) =>
    next === undefined || (next?.trim() || null) === (current?.trim() || null);
  return (
    same(changes.fullName, user.fullName) &&
    same(changes.email?.toLowerCase(), user.email) &&
    same(changes.phoneNumber, user.username) &&
    same(changes.branchCode, user.branchCode)
  );
}
