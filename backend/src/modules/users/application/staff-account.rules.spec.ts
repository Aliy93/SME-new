import type { Principal } from '#core/application/security/principal.js';
import { ForbiddenError } from '#core/domain/errors/app-error.js';
import { SYSTEM_ROLES } from '#modules/authorization/domain/permission-catalogue.js';
import { User, type UserStatus } from '../domain/user.entity.js';
import {
  assertManageable,
  assertRestrictable,
  onlyTakesAccessAway,
  permissionsBeyond,
  sameRoles,
} from './staff-account.rules.js';

const principal = (permissions: string[], userId = 'p-1'): Principal =>
  ({
    userId,
    username: 'someone',
    sessionId: 's-1',
    roles: [],
    permissions,
    attributes: {},
    mfaVerified: true,
    authMethod: 'password',
  }) as unknown as Principal;

const PHONE = '0911000100';

const holding = (role: string) => principal(SYSTEM_ROLES[role]!.permissions);

/** An account holding a role, as it is loaded from the database. */
function account(
  role: string,
  overrides: Partial<{ status: UserStatus; username: string }> = {},
): User {
  const created = User.create(
    {
      // Staff sign in with their mobile number; an older account may still have a username.
      username: overrides.username ?? PHONE,
      email: 'target@nib.et',
      fullName: 'Target Person',
      phoneNumber: PHONE,
      passwordHash: 'h',
      branchCode: 'HQ',
      roleCodes: [role],
      status: overrides.status,
    },
    'creator',
  );
  return User.reconstitute(created.metadata, {
    ...created.toSnapshot(),
    roles: [{ code: role, name: role, permissions: SYSTEM_ROLES[role]!.permissions }],
  });
}

const denials = () => {
  const recordDenial = vi.fn();
  return { authz: { recordDenial } as never, recordDenial };
};

describe('who may manage whose account', () => {
  it.each(['SUPER_ADMIN', 'LOAN_OFFICER', 'CREDIT_MANAGER', 'FINANCE', 'AUDITOR'])(
    'an administrator does not manage a %s account, and the attempt is audited',
    (role) => {
      const { authz, recordDenial } = denials();
      const target = account(role);
      expect(() => assertManageable(authz, holding('ADMIN'), target, 'users:update')).toThrow(
        ForbiddenError,
      );
      expect(recordDenial).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'p-1' }),
        'users:update',
        expect.objectContaining({ type: 'User', id: target.id }),
      );
    },
  );

  it.each(['ADMIN', 'BRANCH_MANAGER', 'USER'])('an administrator manages a %s account', (role) => {
    const { authz, recordDenial } = denials();
    expect(() =>
      assertManageable(authz, holding('ADMIN'), account(role), 'users:update'),
    ).not.toThrow();
    expect(recordDenial).not.toHaveBeenCalled();
  });

  it.each(Object.keys(SYSTEM_ROLES))('a Super Admin manages a %s account', (role) => {
    const { authz } = denials();
    expect(() =>
      assertManageable(authz, holding('SUPER_ADMIN'), account(role), 'users:update'),
    ).not.toThrow();
  });

  it('a branch manager manages ordinary staff, not someone with the same permission everywhere', () => {
    const { authz } = denials();
    expect(() =>
      assertManageable(authz, holding('BRANCH_MANAGER'), account('USER'), 'users:update'),
    ).not.toThrow();
    expect(() =>
      assertManageable(authz, holding('BRANCH_MANAGER'), account('ADMIN'), 'users:update'),
    ).toThrow();
    expect(
      permissionsBeyond(principal(['users:update:branch']), account('BRANCH_MANAGER')),
    ).toEqual(['users:create:branch', 'users:read:branch']);
  });

  it('counts a permission over everything as more than the same one in a branch', () => {
    const editor = User.reconstitute(account('USER').metadata, {
      ...account('USER').toSnapshot(),
      roles: [{ code: 'EDITOR', name: 'Editor', permissions: ['users:update'] }],
    });
    expect(permissionsBeyond(principal(['users:update:branch']), editor)).toEqual(['users:update']);
    expect(permissionsBeyond(principal(['users:*']), editor)).toEqual([]);
    expect(permissionsBeyond(principal(['users:update']), editor)).toEqual([]);
  });

  it('names the reason', () => {
    const { authz } = denials();
    expect(() =>
      assertManageable(authz, holding('ADMIN'), account('SUPER_ADMIN'), 'users:update'),
    ).toThrow('Only a Super Admin can manage a Super Admin account.');
    expect(() =>
      assertManageable(authz, holding('ADMIN'), account('LOAN_OFFICER'), 'users:update'),
    ).toThrow('You cannot manage an account with permissions you do not hold.');
  });

  it('lets an administrator take access away from lending staff, not from a Super Admin', () => {
    const { authz, recordDenial } = denials();
    expect(() =>
      assertRestrictable(authz, holding('ADMIN'), account('CREDIT_MANAGER'), 'users:update'),
    ).not.toThrow();
    expect(() =>
      assertRestrictable(authz, holding('ADMIN'), account('SUPER_ADMIN'), 'users:update'),
    ).toThrow();
    expect(recordDenial).toHaveBeenCalledTimes(1);
    expect(() =>
      assertRestrictable(authz, holding('SUPER_ADMIN'), account('SUPER_ADMIN'), 'users:update'),
    ).not.toThrow();
  });
});

describe('a change that only takes access away', () => {
  const unchanged = {
    fullName: 'Target Person',
    email: 'TARGET@nib.et',
    phoneNumber: PHONE,
    branchCode: 'HQ',
    roles: ['LOAN_OFFICER'],
  };

  it('is locking or disabling an account, with the rest of the form as it was', () => {
    const user = account('LOAN_OFFICER');
    expect(onlyTakesAccessAway(user, { ...unchanged, status: 'DISABLED' })).toBe(true);
    expect(onlyTakesAccessAway(user, { ...unchanged, status: 'LOCKED' })).toBe(true);
    expect(onlyTakesAccessAway(user, { status: 'DISABLED' })).toBe(true);
    expect(
      onlyTakesAccessAway(account('LOAN_OFFICER', { status: 'LOCKED' }), { status: 'DISABLED' }),
    ).toBe(true);
  });

  it.each([
    ['nothing else', {}],
    ['enabling', { status: 'ACTIVE' as const }],
    ['a new e-mail address beside it', { status: 'DISABLED' as const, email: 'other@nib.et' }],
    ['a new name beside it', { status: 'DISABLED' as const, fullName: 'Someone Else' }],
    ['a new phone beside it', { status: 'DISABLED' as const, phoneNumber: '0911000111' }],
    ['a new branch beside it', { status: 'DISABLED' as const, branchCode: 'ADD01' }],
    ['a role beside it', { status: 'DISABLED' as const, roles: ['LOAN_OFFICER', 'FINANCE'] }],
  ])('is not %s', (_label, changes) => {
    expect(onlyTakesAccessAway(account('LOAN_OFFICER'), { ...unchanged, ...changes })).toBe(false);
  });

  it('is not giving an older account its number to sign in with beside it', () => {
    const older = account('LOAN_OFFICER', { username: 'officer' });
    expect(onlyTakesAccessAway(older, { ...unchanged, status: 'DISABLED' })).toBe(false);
    expect(onlyTakesAccessAway(older, { status: 'DISABLED' })).toBe(true);
  });

  it('is not turning a disabled account into a locked one, which more people can unlock', () => {
    expect(
      onlyTakesAccessAway(account('LOAN_OFFICER', { status: 'DISABLED' }), { status: 'LOCKED' }),
    ).toBe(false);
  });
});

describe('role lists', () => {
  it('compare as sets', () => {
    expect(sameRoles(['A', 'B'], ['B', 'A', 'A'])).toBe(true);
    expect(sameRoles(['A'], ['A', 'B'])).toBe(false);
    expect(sameRoles(['A', 'C'], ['A', 'B'])).toBe(false);
  });
});
