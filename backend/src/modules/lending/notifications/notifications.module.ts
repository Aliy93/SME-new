import { Module } from '@nestjs/common';
import { BORROWER_NOTIFIER } from '../kernel/application/ports/borrower-notifier.port.js';
import { SmsBorrowerNotifier } from './application/borrower-notifier.service.js';
import { NotificationsUseCases } from './application/notifications.use-cases.js';
import {
  NOTIFICATION_LOG,
  NOTIFICATION_TEMPLATES,
} from './application/ports/notification.repositories.js';
import {
  PrismaNotificationLogRepository,
  PrismaTemplateRepository,
} from './infrastructure/prisma-notification.repositories.js';
import { NotificationsController } from './presentation/notifications.controller.js';

/**
 * Borrower SMS: editable templates (en/am), the delivery log, and the
 * BorrowerNotifier every lending feature sends messages through.
 */
@Module({
  controllers: [NotificationsController],
  providers: [
    { provide: NOTIFICATION_TEMPLATES, useClass: PrismaTemplateRepository },
    { provide: NOTIFICATION_LOG, useClass: PrismaNotificationLogRepository },
    { provide: BORROWER_NOTIFIER, useClass: SmsBorrowerNotifier },
    NotificationsUseCases,
  ],
  exports: [BORROWER_NOTIFIER, NOTIFICATION_LOG],
})
export class NotificationsModule {}
