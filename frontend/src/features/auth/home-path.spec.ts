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
    // An auditor of the platform only.
    expect(homePathFor({ permissions: ['audit:read'] })).toBe('/approvals');
  });

  it('is a page every signed-in person may open when nothing else is theirs', () => {
    expect(homePathFor({ permissions: [] })).toBe('/approvals');
  });
});
