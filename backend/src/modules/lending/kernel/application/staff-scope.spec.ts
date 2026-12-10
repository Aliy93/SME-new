import type {
  AccountPlacement,
  PrincipalAttributeContributor,
  PrincipalAttributes,
} from '#core/application/ports/principal-attributes.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { SYSTEM_ROLES } from '#modules/authorization/domain/permission-catalogue.js';
import type { StaffUnit } from '#modules/lending/domain/branches.js';
import {
  BRANCHES_ATTRIBUTE,
  BRANCHES_SCOPE,
  BranchesScopePolicy,
  StaffScopeAttributes,
  UNIT_ATTRIBUTE,
} from './staff-scope.js';

const BRANCHES = [
  { code: 'ADD01', name: 'Bole', district: 'AA', active: true },
  { code: 'ADD02', name: 'Piassa', district: 'AA', active: true },
  { code: 'HAW01', name: 'Hawassa', district: 'SI', active: true },
  { code: 'BHD01', name: 'Bahir Dar', district: 'AM', active: true },
];

/** The registry's part these tests need: one contributor, its narrowing (the real one is tested in core). */
function fakeRegistry() {
  let contributor: PrincipalAttributeContributor | null = null;
  const registry = {
    register: (c: PrincipalAttributeContributor) => void (contributor = c),
    resolve: (userId: string) => contributor!.resolve(userId),
    placed: (placement: AccountPlacement) => contributor!.placed!(placement),
    scopingKeys: () => [...(contributor?.scoping ?? [])],
    withheld: () => false,
    narrowedScope: (attributes: Record<string, string | null>, permission: string) =>
      contributor?.narrows?.permissions.includes(permission) && attributes[contributor.narrows.key]
        ? contributor.narrows.scope
        : null,
  } satisfies PrincipalAttributes;
  return registry;
}

function setup(unitsByUser: Record<string, StaffUnit[]>) {
  const registry = fakeRegistry();
  const recordOnCommit = vi.fn();
  const authz = new AuthorizationService({ record: vi.fn().mockResolvedValue(undefined) }, registry);
  const attributes = new StaffScopeAttributes(
    registry,
    {
      providerOf: () => Promise.resolve(null),
      unitsOf: (id: string) => Promise.resolve(unitsByUser[id] ?? []),
      assignUnits: (id: string, units: StaffUnit[]) => {
        unitsByUser[id] = units;
        return Promise.resolve();
      },
    } as never,
    { branches: () => Promise.resolve(BRANCHES) } as never,
    authz,
    { recordOnCommit } as never,
  );
  attributes.onModuleInit();
  return { registry, authz, recordOnCommit };
}

const staff = (userId: string, attributes: Record<string, string | null>, permissions = ['users:read']): Principal => ({
  userId,
  username: userId,
  sessionId: 's',
  roles: [],
  permissions,
  attributes,
  mfaVerified: true,
  authMethod: 'password',
});
const account = (id: string, branchCode: string | null) => ({ type: 'User', id, ownerId: id, attributes: { branchCode } });

describe('staff confined to some branches', () => {
  it('carry the branches they cover, a district spelled out', async () => {
    const { registry } = setup({
      officer: [{ kind: 'BRANCH', code: 'HAW01' }],
      manager: [{ kind: 'DISTRICT', code: 'AA' }, { kind: 'BRANCH', code: 'BHD01' }],
    });
    expect((await registry.resolve('officer'))[BRANCHES_ATTRIBUTE]).toBe('HAW01');
    expect((await registry.resolve('manager'))[BRANCHES_ATTRIBUTE]).toBe('ADD01,ADD02,BHD01');
    expect((await registry.resolve('everywhere'))[BRANCHES_ATTRIBUTE]).toBeNull();
  });

  it('read the accounts of those branches and their own, not the whole bank', async () => {
    const { registry, authz } = setup({ admin: [{ kind: 'BRANCH', code: 'HAW01' }] });
    const confined = staff('admin', await registry.resolve('admin'));
    expect(authz.can(confined, 'users:read', account('a', 'HAW01'))).toBe(true);
    expect(authz.can(confined, 'users:read', account('b', 'ADD01'))).toBe(false);
    expect(authz.can(confined, 'users:read', account('c', null))).toBe(false);
    expect(authz.can(confined, 'users:read', account('admin', 'HQ'))).toBe(true);
    expect(authz.listConstraint(confined, 'users:read')).toEqual({
      kind: 'any-of',
      constraints: [{ ownerId: 'admin' }, { branchCode: 'HAW01' }],
    });
  });

  it('leave staff of every branch, and other permissions, as they were', async () => {
    const { registry, authz } = setup({});
    const everywhere = staff('admin', await registry.resolve('admin'));
    expect(authz.listConstraint(everywhere, 'users:read')).toEqual({ kind: 'all' });
    const { registry: r2, authz: a2 } = setup({ admin: [{ kind: 'BRANCH', code: 'HAW01' }] });
    expect(a2.can(staff('admin', await r2.resolve('admin'), ['roles:read']), 'roles:read')).toBe(true);
  });

  it('see only themselves when their districts hold no branch yet', () => {
    const p = staff('admin', { [UNIT_ATTRIBUTE]: 'DISTRICT:XX', [BRANCHES_ATTRIBUTE]: null });
    expect(BranchesScopePolicy.toConstraint(p)).toEqual([{ ownerId: 'admin' }]);
    expect(BranchesScopePolicy.scope).toBe(BRANCHES_SCOPE);
  });
});

describe('an account given a branch', () => {
  const branch = (code: string): StaffUnit => ({ kind: 'BRANCH', code });
  const place = async (
    units: StaffUnit[],
    { to, from = null, role = 'BRANCH_MANAGER' }: { to: string; from?: string | null; role?: string },
  ) => {
    const unitsByUser: Record<string, StaffUnit[]> = { person: units };
    const { registry, recordOnCommit } = setup(unitsByUser);
    await registry.placed({
      userId: 'person',
      branchCode: to,
      previousBranchCode: from,
      permissions: SYSTEM_ROLES[role]!.permissions,
      actor: { userId: 'admin', username: 'admin' },
    });
    return { units: unitsByUser['person'], recorded: recordOnCommit.mock.calls.map(([entry]) => entry as unknown) };
  };

  it.each(['BRANCH_MANAGER', 'LOAN_OFFICER', 'CREDIT_MANAGER', 'FINANCE', 'APPROVER', 'USER'])(
    'works for that branch from the start: %s',
    async (role) => {
      const { units, recorded } = await place([], { to: 'ET0010132', role });
      expect(units).toEqual([branch('ET0010132')]);
      expect(recorded).toEqual([
        expect.objectContaining({
          actorId: 'admin',
          action: 'STAFF_SCOPE_CHANGED',
          entityId: 'person',
          details: { units: { from: [], to: ['BRANCH:ET0010132'] } },
        }),
      ]);
    },
  );

  it.each(['SUPER_ADMIN', 'ADMIN', 'AUDITOR'])('is not confined in a role that covers the whole bank: %s', async (role) => {
    expect(await place([], { to: 'HAW01', role })).toEqual({ units: [], recorded: [] });
  });

  it('is known by the code borrowers carry', async () => {
    expect((await place([], { to: '0222' })).units).toEqual([branch('222')]);
  });

  it('takes its limit along to another branch', async () => {
    expect((await place([branch('ADD01')], { from: 'ADD01', to: 'HAW01' })).units).toEqual([branch('HAW01')]);
  });

  it.each<[string, StaffUnit[], string | null]>([
    ['every branch', [], 'ADD01'],
    ['a district', [{ kind: 'DISTRICT', code: 'AA' }], 'ADD01'],
    ['another branch', [branch('BHD01')], 'ADD01'],
    ['several branches', [branch('ADD01'), branch('ADD02')], 'ADD01'],
    ['a branch, before it had one itself', [branch('BHD01')], null],
  ])('keeps what Lending staff set: %s', async (_what, units, from) => {
    expect(await place(units, { from, to: 'HAW01' })).toEqual({ units, recorded: [] });
  });
});
