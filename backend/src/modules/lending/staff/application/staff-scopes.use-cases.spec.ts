import type { Principal } from '#core/application/security/principal.js';
import type { StaffUnit } from '#modules/lending/domain/branches.js';
import { StaffScopesUseCases } from './staff-scopes.use-cases.js';

const admin = {
  userId: 'admin-1',
  username: 'useradmin',
  sessionId: 's-1',
  roles: [],
  permissions: ['users:update'],
  attributes: {},
  mfaVerified: true,
  authMethod: 'password',
} as unknown as Principal;

const superAdmin = { ...admin, userId: 'root-2', username: 'root', permissions: ['*'] };

const USERS: Record<string, { id: string; branchCode: null; permissions: string[] }> = {
  officer: { id: 'officer', branchCode: null, permissions: ['lending.loans:read'] },
  clerk: { id: 'clerk', branchCode: null, permissions: ['users:update'] },
  root: { id: 'root', branchCode: null, permissions: ['*'] },
};

function setup(current: string | null = null, currentUnits: StaffUnit[] = []) {
  let provider = current;
  let units = currentUnits;
  const scopes = {
    providerOf: vi.fn(() => Promise.resolve(provider)),
    assign: vi.fn((_user: string, next: string | null, _actor: string) => {
      provider = next;
      return Promise.resolve();
    }),
    providersOf: vi.fn(() => Promise.resolve(new Map<string, string>())),
    unitsOf: vi.fn(() => Promise.resolve(units)),
    unitsOfUsers: vi.fn(() => Promise.resolve(new Map<string, StaffUnit[]>())),
    assignUnits: vi.fn((_user: string, next: StaffUnit[], _actor: string) => {
      units = next;
      return Promise.resolve();
    }),
  };
  const sessions = { terminateAllForUser: vi.fn(() => Promise.resolve()) };
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const authz = { recordDenial: vi.fn() };
  const useCases = new StaffScopesUseCases(
    scopes as never,
    { providerName: (id: string | null) => Promise.resolve(id === 'prov-1' ? 'Nile Microcredit' : null) } as never,
    { findById: (id: string) => Promise.resolve(USERS[id] ?? null) } as never,
    sessions as never,
    authz as never,
    audit as never,
    {
      branches: () =>
        Promise.resolve([
          { code: 'ADD01', name: 'Bole Branch', district: 'AA', active: true },
          { code: 'BHD01', name: 'Bahir Dar Branch', district: 'AM', active: true },
        ]),
      districts: () => Promise.resolve([{ code: 'AA', name: 'Addis Ababa' }]),
    },
    { run: (work: () => Promise<unknown>) => work() } as never,
  );
  return { useCases, scopes, sessions, audit, authz };
}

describe('assigning a staff member to a provider', () => {
  it('limits the member to the provider, ends their sessions so it applies now, and records it', async () => {
    const { useCases, scopes, sessions, audit } = setup(null);
    const view = await useCases.assign(superAdmin, 'officer', 'prov-1');
    expect(view).toEqual({
      userId: 'officer',
      providerId: 'prov-1',
      providerName: 'Nile Microcredit',
      units: [],
    });
    expect(scopes.assign).toHaveBeenCalledWith('officer', 'prov-1', 'root-2');
    expect(sessions.terminateAllForUser).toHaveBeenCalledWith('officer', expect.any(String));
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'STAFF_SCOPE_CHANGED', details: { from: null, to: 'prov-1' } }),
    );
  });

  it('changes nothing, and signs nobody out, when the scope is already that provider', async () => {
    const { useCases, scopes, sessions } = setup('prov-1');
    await useCases.assign(superAdmin, 'officer', 'prov-1');
    expect(scopes.assign).not.toHaveBeenCalled();
    expect(sessions.terminateAllForUser).not.toHaveBeenCalled();
  });

  it('refuses to limit a Super Admin, who sees every provider', async () => {
    const { useCases } = setup(null);
    await expect(useCases.assign(superAdmin, 'root', 'prov-1')).rejects.toMatchObject({ status: 400 });
  });

  it('lets anyone, a Super Admin included, be made platform staff again', async () => {
    const { useCases, scopes } = setup('prov-1');
    await useCases.assign(superAdmin, 'officer', null);
    expect(scopes.assign).toHaveBeenCalledWith('officer', null, 'root-2');
  });

  it('refuses to widen, or narrow, what someone with more permissions may see', async () => {
    const { useCases, scopes, authz } = setup('prov-1');
    await expect(useCases.assign(admin, 'officer', null)).rejects.toThrow('permissions you do not hold');
    await expect(useCases.assign(admin, 'root', null)).rejects.toThrow('Only a Super Admin');
    expect(authz.recordDenial).toHaveBeenCalledTimes(2);
    expect(scopes.assign).not.toHaveBeenCalled();
    await useCases.assign(admin, 'clerk', null);
    expect(scopes.assign).toHaveBeenCalledTimes(1);
  });

  it('is not for someone who is confined themselves', async () => {
    const { useCases, scopes } = setup('prov-1');
    for (const attributes of [{ providerId: 'prov-1' }, { lendingUnits: 'BRANCH:ADD01' }]) {
      const confined = { ...superAdmin, attributes } as unknown as Principal;
      await expect(useCases.assign(confined, 'officer', null)).rejects.toMatchObject({ status: 403 });
      await expect(useCases.assignUnits(confined, 'officer', [])).rejects.toMatchObject({ status: 403 });
    }
    expect(scopes.assign).not.toHaveBeenCalled();
    expect(scopes.assignUnits).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown person or provider', async () => {
    const { useCases } = setup(null);
    await expect(useCases.assign(superAdmin, 'nobody', 'prov-1')).rejects.toMatchObject({ status: 404 });
    await expect(useCases.assign(superAdmin, 'officer', 'prov-9')).rejects.toMatchObject({ status: 404 });
  });
});

describe('assigning a staff member to branches and districts', () => {
  const bole = { kind: 'BRANCH' as const, code: 'ADD01' };
  const addis = { kind: 'DISTRICT' as const, code: 'AA' };

  it('limits the member to them, ends their sessions so it applies now, and records it', async () => {
    const { useCases, scopes, sessions, audit } = setup();
    const view = await useCases.assignUnits(superAdmin, 'officer', [bole, addis, bole]);
    expect(view.units).toEqual([
      { ...bole, name: 'Bole Branch' },
      { ...addis, name: 'Addis Ababa' },
    ]);
    expect(scopes.assignUnits).toHaveBeenCalledWith('officer', [bole, addis], 'root-2');
    expect(sessions.terminateAllForUser).toHaveBeenCalledWith('officer', expect.any(String));
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'STAFF_SCOPE_CHANGED',
        details: { units: { from: [], to: ['BRANCH:ADD01', 'DISTRICT:AA'] } },
      }),
    );
  });

  it('changes nothing, and signs nobody out, when they are already those', async () => {
    const { useCases, scopes, sessions } = setup(null, [bole, addis]);
    await useCases.assignUnits(superAdmin, 'officer', [addis, bole]);
    expect(scopes.assignUnits).not.toHaveBeenCalled();
    expect(sessions.terminateAllForUser).not.toHaveBeenCalled();
  });

  it('gives every branch back when none is chosen', async () => {
    const { useCases, scopes, audit } = setup(null, [bole]);
    await useCases.assignUnits(superAdmin, 'officer', []);
    expect(scopes.assignUnits).toHaveBeenCalledWith('officer', [], 'root-2');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ details: { units: { from: ['BRANCH:ADD01'], to: [] } } }),
    );
  });

  it('takes only what is on the list, but lets a person keep a branch taken off it', async () => {
    const closed = { kind: 'BRANCH' as const, code: 'OLD01' };
    const { useCases, scopes } = setup(null, [closed]);
    await expect(
      useCases.assignUnits(superAdmin, 'officer', [{ kind: 'DISTRICT', code: 'ZZ' }]),
    ).rejects.toMatchObject({ status: 400 });
    await useCases.assignUnits(superAdmin, 'officer', [closed, bole]);
    expect(scopes.assignUnits).toHaveBeenCalledWith('officer', [closed, bole], 'root-2');
  });

  it('refuses a Super Admin, and someone with more permissions than the person asking', async () => {
    const { useCases } = setup();
    await expect(useCases.assignUnits(superAdmin, 'root', [bole])).rejects.toMatchObject({ status: 400 });
    await expect(useCases.assignUnits(admin, 'officer', [bole])).rejects.toThrow('permissions you do not hold');
  });
});
