import type { PrincipalAttributes } from '#core/application/ports/principal-attributes.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { ForbiddenError } from '#core/domain/errors/app-error.js';
import { AuthorizationService } from './authorization.service.js';

const principal = (permissions: string[], branchCode: string | null = 'B01'): Principal => ({
  userId: 'u1',
  username: 'u1',
  sessionId: 's1',
  roles: [],
  permissions,
  attributes: { branchCode },
  mfaVerified: false,
  authMethod: 'password',
});

describe('AuthorizationService', () => {
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const authz = new AuthorizationService(audit);

  it('grants unscoped access through exact, resource wildcard and super wildcard', () => {
    expect(authz.can(principal(['users:read']), 'users:read')).toBe(true);
    expect(authz.can(principal(['users:*']), 'users:read')).toBe(true);
    expect(authz.can(principal(['*']), 'audit:read')).toBe(true);
    expect(authz.can(principal(['users:create']), 'users:read')).toBe(false);
  });

  it('evaluates the :own scope against the resource owner', () => {
    const p = principal(['users:read:own']);
    expect(authz.hasPermission(p, 'users:read')).toBe(true);
    expect(authz.can(p, 'users:read', { type: 'User', ownerId: 'u1' })).toBe(true);
    expect(authz.can(p, 'users:read', { type: 'User', ownerId: 'u2' })).toBe(false);
    expect(authz.can(p, 'users:read')).toBe(false);
  });

  it('evaluates the :branch scope and builds list constraints', () => {
    const p = principal(['users:read:branch']);
    expect(authz.can(p, 'users:read', { type: 'User', attributes: { branchCode: 'B01' } })).toBe(
      true,
    );
    expect(authz.can(p, 'users:read', { type: 'User', attributes: { branchCode: 'B02' } })).toBe(
      false,
    );
    expect(authz.listConstraint(p, 'users:read')).toEqual({
      kind: 'any-of',
      constraints: [{ branchCode: 'B01' }],
    });
  });

  it('never grants a confined person what their confinement withholds, whatever their roles say', () => {
    const confining = new AuthorizationService(audit, {
      withheld: (attributes, permission) =>
        Boolean(attributes['unit']) && ['audit:read', 'users:update'].includes(permission),
    } as PrincipalAttributes);
    const confined = { ...principal(['*']), attributes: { unit: 'B:ADD01' } };
    expect(confining.can(confined, 'audit:read')).toBe(false);
    expect(confining.hasPermission(confined, 'audit:read')).toBe(false);
    expect(confining.hasPermission({ ...confined, permissions: ['users:update:branch'] }, 'users:update')).toBe(false);
    expect(confining.can(confined, 'users:read')).toBe(true);
    expect(confining.can({ ...confined, attributes: { unit: null } }, 'audit:read')).toBe(true);
  });

  it('narrows a bank-wide permission to a confined person’s slice, and fails closed without its policy', () => {
    const attributes = {
      withheld: () => false,
      narrowedScope: (a: Record<string, string | null>, permission: string) =>
        a['unit'] && permission === 'users:read' ? 'slice' : null,
    } as unknown as PrincipalAttributes;
    const confined = { ...principal(['users:read']), attributes: { unit: 'B:ADD01', branches: 'ADD01,ADD02' } };
    const free = { ...confined, attributes: { unit: null, branches: null } };

    // No policy for the slice: nothing at all, rather than the whole bank.
    const unprepared = new AuthorizationService(audit, attributes);
    expect(unprepared.hasPermission(confined, 'users:read')).toBe(false);
    expect(unprepared.can(free, 'users:read')).toBe(true);

    const narrowing = new AuthorizationService(audit, attributes);
    narrowing.registerPolicy({
      scope: 'slice',
      isSatisfied: (p, r) =>
        r.ownerId === p.userId || (p.attributes['branches'] ?? '').split(',').includes(String(r.attributes?.['branchCode'])),
      toConstraint: (p) => [
        { ownerId: p.userId },
        ...(p.attributes['branches'] ?? '').split(',').map((code) => ({ branchCode: code })),
      ],
    });
    const user = (branchCode: string, ownerId = 'other') => ({ type: 'User', ownerId, attributes: { branchCode } });
    expect(narrowing.can(confined, 'users:read', user('ADD02'))).toBe(true);
    expect(narrowing.can(confined, 'users:read', user('HAW01'))).toBe(false);
    expect(narrowing.can(confined, 'users:read', user('HAW01', 'u1'))).toBe(true); // themselves
    expect(narrowing.can(confined, 'users:read')).toBe(false); // no record: not the whole bank
    expect(narrowing.listConstraint(confined, 'users:read')).toEqual({
      kind: 'any-of',
      constraints: [{ ownerId: 'u1' }, { branchCode: 'ADD01' }, { branchCode: 'ADD02' }],
    });
    // Unconfined, and other permissions: unchanged.
    expect(narrowing.listConstraint(free, 'users:read')).toEqual({ kind: 'all' });
    expect(narrowing.can({ ...confined, permissions: ['roles:read'] }, 'roles:read')).toBe(true);
  });

  it('throws and audits denials', () => {
    expect(() => authz.assert(principal([]), 'users:delete')).toThrow(ForbiddenError);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'AUTHZ_DENIED', outcome: 'DENIED' }),
    );
  });
});
