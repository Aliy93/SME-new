'use client';

import { useLendingData } from './lending-api';

/**
 * The provider the signed-in member works for (null: platform staff). Every
 * lending query is already confined to it by the backend; screens use it only
 * to leave out choices that would not apply (a provider filter, the bank's queue).
 */
export const useMyScope = () =>
  useLendingData<'GET /lending/staff-scopes/me'>('/staff-scopes/me', undefined, {
    staleTime: 5 * 60_000,
  });
