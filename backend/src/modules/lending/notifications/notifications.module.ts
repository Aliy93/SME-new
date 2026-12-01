import { Module } from '@nestjs/common';
import { UsersModule } from '#modules/users/users.module.js';
import { BORROWER_NOTIFIER } from '../kernel/application/ports/borrower-notifier.port.js';
import { STAFF_ALERTS } from '../kernel/application/ports/staff-alerts.port.js';
import { SmsBorrowerNotifier } from './application/borrower-notifier.service.js';
import { NotificationsUseCases } from './application/notifications.use-cases.js';
import {
  NOTIFICATION_LOG,
  NOTIFICATION_TEMPLATES,
} from './application/ports/notification.repositories.js';
import { STAFF_EMAIL_LOG, STAFF_EMAIL_TEMPLATES } from './application/ports/staff-email.repositories.js';
import { StaffEmailAlerts } from './application/staff-email-alerts.service.js';
import { StaffEmailsUseCases } from './application/staff-emails.use-cases.js';
import {
  PrismaNotificationLogRepository,
  PrismaTemplateRepository,
} from './infrastructure/prisma-notification.repositories.js';
import {
  PrismaStaffEmailLogRepository,
  PrismaStaffEmailTemplateRepository,
} from './infrastructure/prisma-staff-email.repositories.js';
import { NotificationsController } from './presentation/notifications.controller.js';
import { StaffEmailsController } from './presentation/staff-emails.controller.js';

/**
 * Borrower SMS: editable templates (en/am), the delivery log, and the
 * BorrowerNotifier every lending feature sends messages through. Staff
 * e-mails about work waiting for them: editable templates, the delivery log,
 * and the StaffAlerts features raise them through.
 */
@Module({
  imports: [UsersModule],
  controllers: [NotificationsController, StaffEmailsController],
  providers: [
    { provide: NOTIFICATION_TEMPLATES, useClass: PrismaTemplateRepository },
    { provide: NOTIFICATION_LOG, useClass: PrismaNotificationLogRepository },
    { provide: BORROWER_NOTIFIER, useClass: SmsBorrowerNotifier },
    { provide: STAFF_EMAIL_TEMPLATES, useClass: PrismaStaffEmailTemplateRepository },
    { provide: STAFF_EMAIL_LOG, useClass: PrismaStaffEmailLogRepository },
    { provide: STAFF_ALERTS, useClass: StaffEmailAlerts },
    NotificationsUseCases,
    StaffEmailsUseCases,
  ],
  exports: [BORROWER_NOTIFIER, NOTIFICATION_LOG, STAFF_ALERTS],
})
export class NotificationsModule {}
