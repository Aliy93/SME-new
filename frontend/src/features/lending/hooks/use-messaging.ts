'use client';

import { useLendingAction, useLendingData, useLendingPage, type LendingQuery } from './lending-api';

/** Borrower SMS (component → hook → /api/lending/notifications). Template changes apply at once. */

export const useSmsSummary = () =>
  useLendingData<'GET /lending/notifications/summary'>('/notifications/summary');
export const useSmsTemplates = () =>
  useLendingData<'GET /lending/notifications/templates'>('/notifications/templates');
export const useSmsLogs = (query: LendingQuery) =>
  useLendingPage<'GET /lending/notifications/logs'>('/notifications/logs', query);

export const useUpdateSmsTemplate = () =>
  useLendingAction<
    'PATCH /lending/notifications/templates/{code}',
    { code: string; bodyEn?: string; bodyAm?: string | null; active?: boolean }
  >(({ code, ...body }) => ({
    path: `/notifications/templates/${encodeURIComponent(code)}`,
    method: 'PATCH',
    body,
  }));
