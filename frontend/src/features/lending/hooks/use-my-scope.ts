'use client';

import { useLendingData } from './lending-api';

/**
 * The provider and branches the signed-in member works for (neither: platform
 * staff). Every lending query is already confined to them by the backend;
 * screens use it only to leave out what would not apply (a provider filter, the
 * bank's queue, a report drawn from a provider's accounts).
 */
export const useMyScope = () =>
  useLendingData<'GET /lending/staff-scopes/me'>('/staff-scopes/me', undefined, {
    staleTime: 5 * 60_000,
  });
