import { PrincipalAttributeRegistry } from './principal-attribute.registry.js';

describe('an account given a branch', () => {
  it('is told to every contributor that asked to know', async () => {
    const registry = new PrincipalAttributeRegistry();
    const placed = vi.fn(() => Promise.resolve());
    const resolve = () => Promise.resolve({});
    registry.register({ keys: ['a'], resolve });
    registry.register({ keys: ['b'], resolve, placed });
    const placement = {
      userId: 'u1',
      branchCode: 'HAW01',
      previousBranchCode: null,
      permissions: [],
      actor: { userId: 'admin', username: 'admin' },
    };
    await registry.placed(placement);
    expect(placed).toHaveBeenCalledExactlyOnceWith(placement);
  });
});

describe('the attributes that confine a person', () => {
  const registry = new PrincipalAttributeRegistry();
  registry.register({
    keys: ['provider', 'units'],
    scoping: ['provider', 'units'],
    withholds: ['audit:read'],
    narrows: { key: 'units', scope: 'slice', permissions: ['users:read'] },
    resolve: () => Promise.resolve({}),
  });

  it('narrow a bank-wide permission only for a person with a value for the narrowing key', () => {
    expect(registry.narrowedScope({ provider: null, units: 'BRANCH:HAW01' }, 'users:read')).toBe('slice');
    expect(registry.narrowedScope({ provider: 'p1', units: null }, 'users:read')).toBeNull();
    expect(registry.narrowedScope({ provider: null, units: null }, 'users:read')).toBeNull();
  });

  it('narrow only the permissions named', () => {
    expect(registry.narrowedScope({ provider: null, units: 'BRANCH:HAW01' }, 'roles:read')).toBeNull();
  });

  it('still withhold what reaches beyond any slice', () => {
    expect(registry.withheld({ provider: 'p1', units: null }, 'audit:read')).toBe(true);
    expect(registry.withheld({ provider: null, units: null }, 'audit:read')).toBe(false);
  });
});
