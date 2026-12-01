import { lp } from '../permissions';
import { staffRoute } from './lending-route';

/**
 * Borrower SMS: templates, the delivery log (NestJS /lending/notifications) and
 * campaigns (/lending/campaigns); staff e-mails: templates and the delivery log.
 */

export const smsSummary = staffRoute(
  'GET /lending/notifications/summary',
  lp('notifications', 'read'),
);
export const listSmsTemplates = staffRoute(
  'GET /lending/notifications/templates',
  lp('notifications.templates', 'read'),
);
export const updateSmsTemplate = staffRoute(
  'PATCH /lending/notifications/templates/{code}',
  lp('notifications.templates', 'update'),
);
export const listSmsLogs = staffRoute(
  'GET /lending/notifications/logs',
  lp('notifications.logs', 'read'),
  { query: ['status', 'template', 'phone', 'from', 'to', 'page', 'pageSize'] },
);

/** E-mails to lending staff about work waiting for them (NestJS /lending/notifications/email). */
export const staffEmailSummary = staffRoute(
  'GET /lending/notifications/email/summary',
  lp('notifications', 'read'),
);
export const listStaffEmailTemplates = staffRoute(
  'GET /lending/notifications/email/templates',
  lp('notifications.templates', 'read'),
);
export const updateStaffEmailTemplate = staffRoute(
  'PATCH /lending/notifications/email/templates/{code}',
  lp('notifications.templates', 'update'),
);
export const listStaffEmailLogs = staffRoute(
  'GET /lending/notifications/email/logs',
  lp('notifications.logs', 'read'),
  { query: ['status', 'template', 'recipient', 'from', 'to', 'page', 'pageSize'] },
);

const campaigns = (action: 'read' | 'create' | 'update') => lp('notifications.campaigns', action);
export const listCampaigns = staffRoute('GET /lending/campaigns', campaigns('read'), {
  query: ['status', 'page', 'pageSize'],
});
export const createCampaign = staffRoute('POST /lending/campaigns', campaigns('create'));
export const previewCampaign = staffRoute('POST /lending/campaigns/preview', campaigns('create'), {
  timeoutMs: 60_000,
});
export const getCampaign = staffRoute('GET /lending/campaigns/{id}', campaigns('read'));
export const reviseCampaign = staffRoute('PUT /lending/campaigns/{id}', campaigns('update'));
export const campaignRecipients = staffRoute(
  'GET /lending/campaigns/{id}/recipients',
  campaigns('read'),
  { query: ['status', 'page', 'pageSize'] },
);
export const submitCampaign = staffRoute(
  'POST /lending/campaigns/{id}/submit',
  campaigns('create'),
);
export const pauseCampaign = staffRoute('POST /lending/campaigns/{id}/pause', campaigns('update'));
export const resumeCampaign = staffRoute(
  'POST /lending/campaigns/{id}/resume',
  campaigns('update'),
);
export const cancelCampaign = staffRoute(
  'POST /lending/campaigns/{id}/cancel',
  campaigns('update'),
);
export const borrowerOffers = staffRoute(
  'GET /lending/borrowers/{id}/offers',
  lp('borrowers', 'read'),
);
export const setBorrowerOffers = staffRoute(
  'PUT /lending/borrowers/{id}/offers',
  lp('borrowers', 'update'),
);
