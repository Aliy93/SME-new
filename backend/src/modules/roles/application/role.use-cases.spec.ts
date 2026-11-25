import type { Principal } from '#core/application/security/principal.js';
import { ConcurrencyError, ForbiddenError } from '#core/domain/errors/app-error.js';
import { Role } from '../domain/role.entity.js';
import { UpdateRoleUseCase } from './role.use-cases.js';

const superAdmin = { userId: 'root', username: 'root', permissions: ['*'] } as unknown as Principal;

function setup(permissionCodes = ['users:read', 'audit:read']) {
  const role = Role.create({ code: 'CLERKS', name: 'Clerks', permissionCodes }, 'creator');
  const roles = {
    getById: vi.fn(() => Promise.resolve(role)),
    listPermissions: () =>
      Promise.resolve(
        ['users:read', 'audit:read', 'users:update', 'lending.loans:read'].map((code) => ({
          code,
          description: null,
        })),
      ),
    update: vi.fn((r: Role) => Promise.resolve(r)),
    memberIds: vi.fn(() => Promise.resolve(['u-1', 'u-2'])),
  };
  const sessions = {
    terminateAllForUser: vi.fn((_id: string, _reason: string) => Promise.resolve(1)),
  };
  const useCase = new UpdateRoleUseCase(
    roles as never,
    { run: <T>(work: () => Promise<T>) => work() } as never,
    sessions,
    { recordDenial: vi.fn() } as never,
  );
  const update = (
    changes: { name?: string; description?: string | null; permissions?: string[] },
    principal = superAdmin,
  ) => useCase.execute({ principal, id: role.id, version: role.version, ...changes });
  return { role, roles, sessions, useCase, update };
}

describe('changing a role', () => {
  it.each([
    ['a permission is removed', ['users:read']],
    ['a permission is added', ['users:read', 'audit:read', 'users:update']],
    ['one is swapped for another', ['users:read', 'users:update']],
    ['a lending permission is added', ['users:read', 'audit:read', 'lending.loans:read']],
  ])('ends every member’s sessions when %s', async (_label, permissions) => {
    const { update, sessions } = setup();
    await update({ permissions });
    expect(sessions.terminateAllForUser.mock.calls).toEqual([
      ['u-1', 'role_changed'],
      ['u-2', 'role_changed'],
    ]);
  });

  it('signs nobody out when the permissions stay the same', async () => {
    const { update, roles, sessions } = setup();
    await update({
      name: 'Senior Clerks',
      description: 'x',
      permissions: ['audit:read', 'users:read'],
    });
    expect(roles.memberIds).not.toHaveBeenCalled();
    expect(sessions.terminateAllForUser).not.toHaveBeenCalled();
  });

  it('signs nobody out when the change is refused', async () => {
    const { update, useCase, role, sessions } = setup();
    const clerk = {
      userId: 'c',
      username: 'c',
      permissions: ['users:read'],
    } as unknown as Principal;
    await expect(update({ permissions: ['users:read', 'users:update'] }, clerk)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(
      useCase.execute({
        principal: superAdmin,
        id: role.id,
        version: 99,
        permissions: ['users:read'],
      }),
    ).rejects.toThrow(ConcurrencyError);
    expect(sessions.terminateAllForUser).not.toHaveBeenCalled();
  });
});
