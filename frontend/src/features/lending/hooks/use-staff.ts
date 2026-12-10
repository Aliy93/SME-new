'use client';

import { useLocale } from 'next-intl';
import type { ApiSchemas } from '@/shared/api';
import { useLendingAction, useLendingData } from './lending-api';

/**
 * Which provider, branches and districts each staff account works for
 * (component → hook → /api/lending/staff-scopes).
 */

export type StaffUnit = Pick<ApiSchemas['LendingStaffScope']['units'][number], 'kind' | 'code'>;

export const useStaffScopes = (userIds: string[]) =>
  useLendingData<'GET /lending/staff-scopes'>(
    '/staff-scopes',
    { userIds: [...userIds].sort().join(','), locale: useLocale() },
    // Read again on each visit: giving someone a branch on Users changes it too.
    { enabled: userIds.length > 0, staleTime: 0 },
  );

export const useStaffUnits = (enabled: boolean) =>
  useLendingData<'GET /lending/staff-scopes/units'>(
    '/staff-scopes/units',
    { locale: useLocale() },
    { enabled },
  );

export const useSetStaffUnits = () =>
  useLendingAction<
    'PUT /lending/staff-scopes/{userId}/units',
    { userId: string; units: StaffUnit[] }
  >(({ userId, units }) => ({
    path: `/staff-scopes/${encodeURIComponent(userId)}/units`,
    method: 'PUT',
    body: { units },
  }));

export const useSetStaffScope = () =>
  useLendingAction<
    'PUT /lending/staff-scopes/{userId}',
    { userId: string; providerId: string | null }
  >(({ userId, providerId }) => ({
    path: `/staff-scopes/${encodeURIComponent(userId)}`,
    method: 'PUT',
    body: { providerId },
  }));
