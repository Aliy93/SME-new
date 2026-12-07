import { describe, expect, it } from 'vitest';
import { appConfig } from '@/infrastructure/config/app.config';
import { homePathFor } from './home-path';

describe('where a person starts after signing in', () => {
  it('is the lending dashboard for whoever may open it', () => {
    expect(homePathFor({ permissions: ['*'] })).toBe(appConfig.app.homePath);
    expect(homePathFor({ permissions: ['lending.dashboard:read', 'lending.loans:read'] })).toBe(
      '/admin',
    );
  });

  it('is the first page of their own menu for staff without it', () => {
    // An administrator of users and settings (the demo "useradmin").
    expect(homePathFor({ permissions: ['users:read', 'roles:read', 'settings:read'] })).toBe(
      '/admin/staff',
    );
    // An auditor of the platform only: their work, not the approvals everyone has.
    expect(homePathFor({ permissions: ['audit:read'] })).toBe('/audit');
  });

  it('is My profile for a standard user, whose only right is their own record', () => {
    expect(homePathFor({ permissions: ['users:read:own'] })).toBe('/profile');
    expect(homePathFor({ permissions: [] })).toBe('/profile');
  });

  it('is the staff list of a branch manager, which holds their branch', () => {
    expect(homePathFor({ permissions: ['users:read:branch', 'users:update:branch'] })).toBe(
      '/admin/staff',
    );
  });
});
