import type { Principal } from '#core/application/security/principal.js';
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

const USERS: Record<string, { id: string; permissions: string[] }> = {
  officer: { id: 'officer', permissions: ['lending.loans:read'] },
  root: { id: 'root', permissions: ['*'] },
};

function setup(current: string | null = null) {
  const scopes = {
    providerOf: vi.fn(() => Promise.resolve(current)),
    assign: vi.fn(() => Promise.resolve()),
    providersOf: vi.fn(() => Promise.resolve(new Map<string, string>())),
  };
  const sessions = { terminateAllForUser: vi.fn(() => Promise.resolve()) };
  const audit = { record: vi.fn(() => Promise.resolve()) };
  const useCases = new StaffScopesUseCases(
    scopes as never,
    { providerName: (id: string | null) => Promise.resolve(id === 'prov-1' ? 'Nile Microcredit' : null) } as never,
    { findById: (id: string) => Promise.resolve(USERS[id] ?? null) } as never,
    sessions as never,
    audit as never,
  );
  return { useCases, scopes, sessions, audit };
}

describe('assigning a staff member to a provider', () => {
  it('limits the member to the provider, ends their sessions so it applies now, and records it', async () => {
    const { useCases, scopes, sessions, audit } = setup(null);
    const view = await useCases.assign(admin, 'officer', 'prov-1');
    expect(view).toEqual({ userId: 'officer', providerId: 'prov-1', providerName: 'Nile Microcredit' });
    expect(scopes.assign).toHaveBeenCalledWith('officer', 'prov-1', 'admin-1');
    expect(sessions.terminateAllForUser).toHaveBeenCalledWith('officer', expect.any(String));
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'STAFF_SCOPE_CHANGED', details: { from: null, to: 'prov-1' } }),
    );
  });

  it('changes nothing, and signs nobody out, when the scope is already that provider', async () => {
    const { useCases, scopes, sessions } = setup('prov-1');
    await useCases.assign(admin, 'officer', 'prov-1');
    expect(scopes.assign).not.toHaveBeenCalled();
    expect(sessions.terminateAllForUser).not.toHaveBeenCalled();
  });

  it('refuses to limit a Super Admin, who sees every provider', async () => {
    const { useCases } = setup(null);
    await expect(useCases.assign(admin, 'root', 'prov-1')).rejects.toMatchObject({ status: 400 });
  });

  it('lets anyone, a Super Admin included, be made platform staff again', async () => {
    const { useCases, scopes } = setup('prov-1');
    await useCases.assign(admin, 'officer', null);
    expect(scopes.assign).toHaveBeenCalledWith('officer', null, 'admin-1');
  });

  it('answers 404 for an unknown person or provider', async () => {
    const { useCases } = setup(null);
    await expect(useCases.assign(admin, 'nobody', 'prov-1')).rejects.toMatchObject({ status: 404 });
    await expect(useCases.assign(admin, 'officer', 'prov-9')).rejects.toMatchObject({ status: 404 });
  });
});
