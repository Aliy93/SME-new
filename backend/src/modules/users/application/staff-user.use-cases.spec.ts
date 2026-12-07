import type { Principal } from '#core/application/security/principal.js';
import { ForbiddenError, ValidationError } from '#core/domain/errors/app-error.js';
import { SYSTEM_ROLES } from '#modules/authorization/domain/permission-catalogue.js';
import { grantsUnscoped } from '#modules/authorization/domain/permission.js';
import { User } from '../domain/user.entity.js';
import { DeleteUserUseCase } from './delete-user.use-case.js';
import { RestoreUserUseCase } from './restore-user.use-case.js';
import { UpdateUserUseCase, type UpdateUserInput } from './update-user.use-case.js';
import {
  ResetUserPasswordUseCase,
  EndUserSessionsUseCase,
  UnlockUserUseCase,
} from './user-admin.use-cases.js';

const actor = (role: string): Principal =>
  ({
    userId: `actor-${role}`,
    username: role.toLowerCase(),
    sessionId: 's-1',
    roles: [role],
    permissions: SYSTEM_ROLES[role]!.permissions,
    attributes: {},
    mfaVerified: true,
    authMethod: 'password',
  }) as unknown as Principal;

function account(role: string, status: 'ACTIVE' | 'LOCKED' | 'DISABLED' = 'ACTIVE'): User {
  const created = User.create(
    {
      username: 'target',
      email: 'target@nib.et',
      fullName: 'Target Person',
      passwordHash: 'old-hash',
      branchCode: 'HQ',
      roleCodes: [role],
      status,
    },
    'creator',
  );
  return User.reconstitute(created.metadata, {
    ...created.toSnapshot(),
    roles: [{ code: role, name: role, permissions: SYSTEM_ROLES[role]!.permissions }],
  });
}

function setup(user: User) {
  const repository = {
    getById: vi.fn(() => Promise.resolve(user)),
    findByEmail: vi.fn(() => Promise.resolve(null)),
    findRoles: vi.fn((codes: string[]) =>
      Promise.resolve(
        codes.map((code) => ({
          code,
          name: code,
          permissions: SYSTEM_ROLES[code]?.permissions ?? [],
        })),
      ),
    ),
    update: vi.fn((u: User) => Promise.resolve(u)),
    softDelete: vi.fn((u: User) => Promise.resolve(u)),
    restore: vi.fn((u: User) => Promise.resolve(u)),
  };
  const sessions = {
    terminateAllForUser: vi.fn((_id: string, _reason: string) => Promise.resolve(1)),
  };
  const recordDenial = vi.fn();
  const authz = {
    assert: (principal: Principal, permission: string) => {
      if (!principal.permissions.some((held) => grantsUnscoped(held, permission)))
        throw new ForbiddenError();
    },
    recordDenial,
  };
  const passwords = {
    policy: { password: { changeOnFirstLogin: true } },
    assertAcceptable: () => Promise.resolve(),
    remember: () => Promise.resolve(),
  };
  const tx = { run: <T>(work: () => Promise<T>) => work() };
  return {
    repository,
    sessions,
    recordDenial,
    update: new UpdateUserUseCase(repository as never, tx as never, sessions, authz as never),
    reset: new ResetUserPasswordUseCase(
      repository as never,
      { hash: () => Promise.resolve('new-hash') } as never,
      sessions,
      { publish: () => Promise.resolve() } as never,
      authz as never,
      passwords as never,
    ),
    unlock: new UnlockUserUseCase(repository as never, authz as never),
    endSessions: new EndUserSessionsUseCase(repository as never, sessions, authz as never),
    remove: new DeleteUserUseCase(repository as never, sessions, authz as never),
    restore: new RestoreUserUseCase(repository as never, authz as never),
  };
}

const change = (
  user: User,
  principal: Principal,
  changes: Partial<UpdateUserInput>,
): UpdateUserInput => ({
  principal,
  id: user.id,
  version: user.version,
  ...changes,
});

describe('managing privileged accounts', () => {
  it.each(['SUPER_ADMIN', 'LOAN_OFFICER'])(
    'an administrator cannot take over a %s account',
    async (role) => {
      const user = account(role);
      const { update, reset, repository, recordDenial } = setup(user);
      const admin = actor('ADMIN');
      await expect(reset.execute(admin, user.id, 'Temporary#1234')).rejects.toThrow(ForbiddenError);
      await expect(update.execute(change(user, admin, { email: 'mine@nib.et' }))).rejects.toThrow(
        ForbiddenError,
      );
      await expect(update.execute(change(user, admin, { roles: ['USER'] }))).rejects.toThrow(
        ForbiddenError,
      );
      expect(user.passwordHash).toBe('old-hash');
      expect(user.email).toBe('target@nib.et');
      expect(repository.update).not.toHaveBeenCalled();
      expect(recordDenial).toHaveBeenCalledTimes(3);
    },
  );

  it('a Super Admin still can', async () => {
    const user = account('LOAN_OFFICER');
    const { update, reset } = setup(user);
    await reset.execute(actor('SUPER_ADMIN'), user.id, 'Temporary#1234');
    expect(user.passwordHash).toBe('new-hash');
    await update.execute(change(user, actor('SUPER_ADMIN'), { email: 'new@nib.et' }));
    expect(user.email).toBe('new@nib.et');
  });

  it('an administrator gives the standard User role and a branch manager role', async () => {
    // users:read covers what the User role gives (users:read:own), and the
    // branch forms of what the administrator holds everywhere.
    const user = account('USER');
    const { update, recordDenial } = setup(user);
    await update.execute(change(user, actor('ADMIN'), { roles: ['USER', 'BRANCH_MANAGER'] }));
    expect(user.roleCodes).toEqual(['USER', 'BRANCH_MANAGER']);
    expect(recordDenial).not.toHaveBeenCalled();
  });

  it('an administrator can still lock, disable, unlock and sign out lending staff', async () => {
    const user = account('LOAN_OFFICER');
    const { update, unlock, endSessions, sessions } = setup(user);
    const admin = actor('ADMIN');
    await update.execute(change(user, admin, { status: 'LOCKED' }));
    expect(user.status).toBe('LOCKED');
    await unlock.execute(admin, user.id);
    expect(user.status).toBe('ACTIVE');
    await endSessions.execute(admin, user.id);
    await update.execute(change(user, admin, { status: 'DISABLED' }));
    expect(user.status).toBe('DISABLED');
    expect(sessions.terminateAllForUser).toHaveBeenLastCalledWith(user.id, 'status:DISABLED');
    // Enabling it again gives the powers back: not an administrator's decision.
    await expect(update.execute(change(user, admin, { status: 'ACTIVE' }))).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('an administrator can neither lock nor delete a Super Admin', async () => {
    const user = account('SUPER_ADMIN');
    const { update, remove, repository } = setup(user);
    await expect(
      update.execute(change(user, actor('ADMIN'), { status: 'LOCKED' })),
    ).rejects.toThrow(ForbiddenError);
    await expect(remove.execute({ principal: actor('ADMIN'), id: user.id })).rejects.toThrow(
      ForbiddenError,
    );
    expect(repository.softDelete).not.toHaveBeenCalled();
  });

  it('an administrator deletes a lending account but does not restore it', async () => {
    const user = account('LOAN_OFFICER');
    const { remove, restore, repository } = setup(user);
    await remove.execute({ principal: actor('ADMIN'), id: user.id });
    expect(repository.softDelete).toHaveBeenCalledTimes(1);
    await expect(restore.execute({ principal: actor('ADMIN'), id: user.id })).rejects.toThrow(
      ForbiddenError,
    );
    await restore.execute({ principal: actor('SUPER_ADMIN'), id: user.id });
    expect(repository.restore).toHaveBeenCalledTimes(1);
  });
});

describe('a change of what an account may do', () => {
  const admin = actor('SUPER_ADMIN');

  it('ends its sessions when a role is added or removed', async () => {
    const user = account('USER');
    const { update, sessions } = setup(user);
    await update.execute(change(user, admin, { roles: ['USER', 'AUDITOR'] }));
    expect(sessions.terminateAllForUser).toHaveBeenCalledWith(user.id, 'role_changed');
  });

  it('moves it only to an open branch on the list, and lets it keep one that closed', async () => {
    const user = account('USER'); // in HQ, which has since closed
    const { repository, sessions } = setup(user);
    const branches = { isOpen: (code: string) => Promise.resolve(code === 'ADD01') };
    const update = new UpdateUserUseCase(
      repository as never,
      { run: <T>(work: () => Promise<T>) => work() } as never,
      sessions,
      { assert: () => undefined, recordDenial: vi.fn() } as never,
      branches,
    );
    await expect(update.execute(change(user, admin, { branchCode: 'NOWHERE' }))).rejects.toThrow(
      ValidationError,
    );
    await update.execute(change(user, admin, { branchCode: 'HQ', fullName: 'Renamed' }));
    expect(user.branchCode).toBe('HQ');
    await update.execute(change(user, admin, { branchCode: 'ADD01' }));
    expect(user.branchCode).toBe('ADD01');
  });

  it('ends its sessions when the branch changes', async () => {
    const user = account('USER');
    const { update, sessions } = setup(user);
    await update.execute(change(user, admin, { branchCode: 'ADD01' }));
    expect(sessions.terminateAllForUser).toHaveBeenCalledWith(user.id, 'branch_changed');
  });

  it('signs nobody out for a name, or for a form sent back with the same roles', async () => {
    const user = account('USER');
    const { update, sessions } = setup(user);
    await update.execute(
      change(user, admin, {
        fullName: 'New Name',
        roles: ['USER'],
        branchCode: 'HQ',
        status: 'ACTIVE',
      }),
    );
    expect(sessions.terminateAllForUser).not.toHaveBeenCalled();
  });
});

describe('containment', () => {
  it('is recognised before the request is held for approval', async () => {
    const user = account('LOAN_OFFICER');
    const { update } = setup(user);
    const admin = actor('ADMIN');
    await expect(
      update.onlyTakesAccessAway(change(user, admin, { status: 'DISABLED' })),
    ).resolves.toBe(true);
    await expect(
      update.onlyTakesAccessAway(change(user, admin, { fullName: 'Other' })),
    ).resolves.toBe(false);
    await expect(
      update.onlyTakesAccessAway(change(user, actor('USER'), { status: 'DISABLED' })),
    ).rejects.toThrow(ForbiddenError);
  });
});
