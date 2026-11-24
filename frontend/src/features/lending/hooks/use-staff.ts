'use client';

import { useLendingAction, useLendingData } from './lending-api';

/** Which provider each staff account works for (component → hook → /api/lending/staff-scopes). */

export const useStaffScopes = (userIds: string[]) =>
  useLendingData<'GET /lending/staff-scopes'>(
    '/staff-scopes',
    { userIds: [...userIds].sort().join(',') },
    { enabled: userIds.length > 0 },
  );

export const useSetStaffScope = () =>
  useLendingAction<
    'PUT /lending/staff-scopes/{userId}',
    { userId: string; providerId: string | null }
  >(({ userId, providerId }) => ({
    path: `/staff-scopes/${encodeURIComponent(userId)}`,
    method: 'PUT',
    body: { providerId },
  }));
