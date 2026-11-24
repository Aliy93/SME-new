import { lp } from '../permissions';
import { staffRoute } from './lending-route';

/**
 * Borrower SMS: templates and the delivery log → NestJS /lending/notifications.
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
