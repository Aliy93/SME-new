import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  renderTemplate,
  TEMPLATES_BY_CODE,
  type TemplateName,
} from '#modules/lending/domain/notification-templates.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import type {
  BorrowerMessage,
  BorrowerNotifier,
  NotifyOutcome,
} from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import { SMS_GATEWAY, type SmsGateway } from '#modules/lending/kernel/application/ports/sms-gateway.port.js';
import {
  NOTIFICATION_LOG,
  NOTIFICATION_TEMPLATES,
  type NotificationLogRepository,
  type TemplateRepository,
} from './ports/notification.repositories.js';

/**
 * Borrower SMS. The wording comes from Notifications → Templates, falling back
 * to the defaults in domain/notification-templates.ts. Every message is logged
 * as it was sent.
 */
@Injectable()
export class SmsBorrowerNotifier implements BorrowerNotifier {
  private readonly logger = new Logger('BorrowerNotifier');

  constructor(
    @Inject(NOTIFICATION_TEMPLATES) private readonly templates: TemplateRepository,
    @Inject(NOTIFICATION_LOG) private readonly log: NotificationLogRepository,
    @Inject(SMS_GATEWAY) private readonly sms: SmsGateway,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
    private readonly settings: LendingSettings,
  ) {}

  async isTemplateActive(code: TemplateName): Promise<boolean> {
    return (await this.templates.get(code))?.active ?? true;
  }

  /** The provider whose book a message belongs to, when the caller did not say. */
  private async providerFor(entity?: string, entityId?: string): Promise<string | null> {
    if (!entityId) return null;
    if (entity === 'Loan') return (await this.directory.loan(entityId))?.providerId ?? null;
    if (entity === 'LoanApplication') return this.directory.applicationProvider(entityId);
    return null;
  }

  async notify(input: BorrowerMessage): Promise<NotifyOutcome | null> {
    try {
      const definition = TEMPLATES_BY_CODE.get(input.template);
      if (!definition) throw new Error(`Unknown template ${input.template}`);

      const [saved, providerId, enabled, language, platform] = await Promise.all([
        this.templates.get(input.template),
        input.providerId ?? this.providerFor(input.entity, input.entityId),
        this.settings.notificationsEnabled(),
        this.settings.smsLanguage(),
        this.settings.platformName(),
      ]);

      // An edited row owns both languages: clearing its Amharic text means
      // "send English", not "go back to the default Amharic".
      const bodyEn = saved?.bodyEn ?? definition.bodyEn;
      const bodyAm = saved ? saved.bodyAm : definition.bodyAm;
      const amharic = language === 'am' && Boolean(bodyAm?.trim());
      const source = amharic && bodyAm ? bodyAm : bodyEn;
      const body = renderTemplate(source, {
        platform: platform || 'SME Lending',
        ...input.vars,
        ...(amharic ? input.varsAm : undefined),
      });

      const skipped = !enabled
        ? 'Borrower SMS is switched off in Settings.'
        : saved && !saved.active
          ? 'This message is switched off under Notifications → Templates.'
          : null;

      const result = skipped ? null : await this.sms.send(input.phone, body);
      const status: NotifyOutcome = skipped ? 'SKIPPED' : result?.ok ? 'SENT' : 'FAILED';

      await this.log.record({
        recipient: input.phone,
        template: input.template,
        body,
        status,
        error: skipped ?? (result?.ok ? null : (result?.error ?? 'Unknown error').slice(0, 1000)),
        entity: input.entity,
        entityId: input.entityId,
        providerId,
      });
      return status;
    } catch (error) {
      this.logger.error({ err: error, template: input.template }, 'Borrower notification failed');
      return null;
    }
  }
}
