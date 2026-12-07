import { covers, grantedScope, grantsUnscoped } from './permission.js';

describe('what a held permission already gives', () => {
  it.each([
    ['users:read', 'users:read'],
    ['*', 'users:read:own'],
    ['users:*', 'users:read'],
    ['users:read', 'users:read:own'],
    ['users:read', 'users:read:branch'],
    ['users:*', 'users:create:branch'],
    ['users:read:branch', 'users:read:branch'],
    ['users:read:branch', 'users:read:own'],
    ['users:*:branch', 'users:update:branch'],
  ])('%s covers %s', (held, permission) => {
    expect(covers(held, permission)).toBe(true);
  });

  it.each([
    ['users:read:branch', 'users:read'],
    ['users:read:own', 'users:read:branch'],
    ['users:read:own', 'users:read'],
    ['users:read', 'users:update:own'],
    ['users:read', 'roles:read:own'],
    ['users:*:branch', 'users:read'],
    ['roles:*', 'users:read:own'],
  ])('%s does not cover %s', (held, permission) => {
    expect(covers(held, permission)).toBe(false);
  });
});

describe('access checks stay as they were', () => {
  it('gives unscoped access only through an unscoped grant', () => {
    expect(grantsUnscoped('users:read', 'users:read')).toBe(true);
    expect(grantsUnscoped('users:read:branch', 'users:read')).toBe(false);
  });

  it('names the scope a scoped grant gives', () => {
    expect(grantedScope('users:read:branch', 'users:read')).toBe('branch');
    expect(grantedScope('users:read', 'users:read')).toBeNull();
  });
});
