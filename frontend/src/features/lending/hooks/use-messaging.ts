'use client';

import { useLendingAction, useLendingData, useLendingPage, type LendingQuery } from './lending-api';

/**
 * Borrower SMS (component → hook → /api/lending/notifications) and campaigns
 * (/api/lending/campaigns). Template changes apply at once; a campaign starts
 * only when a second person approves it.
 */

export const useSmsSummary = (enabled = true) =>
  useLendingData<'GET /lending/notifications/summary'>('/notifications/summary', undefined, {
    enabled,
  });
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

/** E-mails to lending staff about work waiting for them: templates and the delivery log. */
export const useStaffEmailSummary = (enabled = true) =>
  useLendingData<'GET /lending/notifications/email/summary'>(
    '/notifications/email/summary',
    undefined,
    { enabled },
  );
export const useStaffEmailTemplates = () =>
  useLendingData<'GET /lending/notifications/email/templates'>('/notifications/email/templates');
export const useStaffEmailLogs = (query: LendingQuery) =>
  useLendingPage<'GET /lending/notifications/email/logs'>('/notifications/email/logs', query);

export const useUpdateStaffEmailTemplate = () =>
  useLendingAction<
    'PATCH /lending/notifications/email/templates/{code}',
    { code: string; subject?: string; body?: string; active?: boolean }
  >(({ code, ...body }) => ({
    path: `/notifications/email/templates/${encodeURIComponent(code)}`,
    method: 'PATCH',
    body,
  }));

export interface CampaignDraft {
  name: string;
  purpose: 'NOTICE' | 'OFFER';
  providerId: string | null;
  audience: {
    group: 'ALL' | 'NEVER_BORROWED' | 'OPEN_LOAN' | 'DUE_SOON' | 'OVERDUE' | 'PAID_OFF';
    productId: string | null;
    days: number | null;
  };
  bodyEn: string;
  bodyAm: string;
  startOn: string;
}

const seg = encodeURIComponent;
export const useCampaigns = (query: LendingQuery) =>
  useLendingPage<'GET /lending/campaigns'>('/campaigns', query);
export const useCampaignRecipients = (id: string, query: LendingQuery) =>
  useLendingPage<'GET /lending/campaigns/{id}/recipients'>(
    `/campaigns/${seg(id)}/recipients`,
    query,
  );
export const useCampaignPreview = () =>
  useLendingAction<'POST /lending/campaigns/preview', CampaignDraft>(
    (body) => ({ path: '/campaigns/preview', body }),
    { invalidates: false },
  );
/** Saves a draft; with an id, changes one. */
export const useSaveCampaign = () =>
  useLendingAction<
    'POST /lending/campaigns' | 'PUT /lending/campaigns/{id}',
    CampaignDraft & { id?: string; version?: number }
  >(({ id, version, ...draft }) =>
    id
      ? { path: `/campaigns/${seg(id)}`, method: 'PUT', body: { ...draft, version } }
      : { path: '/campaigns', body: { ...draft } },
  );
export const useSubmitCampaign = () =>
  useLendingAction<'POST /lending/campaigns/{id}/submit', string>((id) => ({
    path: `/campaigns/${seg(id)}/submit`,
  }));
export const useCampaignAction = () =>
  useLendingAction<
    'POST /lending/campaigns/{id}/pause',
    { id: string; action: 'pause' | 'resume' | 'cancel' }
  >(({ id, action }) => ({ path: `/campaigns/${seg(id)}/${action}` }));

export const useBorrowerOffers = (borrowerId: string) =>
  useLendingData<'GET /lending/borrowers/{id}/offers'>(`/borrowers/${seg(borrowerId)}/offers`);
export const useSetBorrowerOffers = () =>
  useLendingAction<'PUT /lending/borrowers/{id}/offers', { id: string; accepts: boolean }>(
    ({ id, accepts }) => ({
      path: `/borrowers/${seg(id)}/offers`,
      method: 'PUT',
      body: { accepts },
    }),
  );
