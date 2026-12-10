import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import { MAILER, type Mailer } from '#core/application/ports/mail.port.js';
import {
  PRINCIPAL_ATTRIBUTES,
  type PrincipalAttributes,
} from '#core/application/ports/principal-attributes.port.js';
import {
  staffEmailParagraphs,
  STAFF_EMAILS_BY_CODE,
  type StaffEmailDefinition,
} from '#modules/lending/domain/staff-email-templates.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import type { NotifyOutcome } from '#modules/lending/kernel/application/ports/borrower-notifier.port.js';
import {
  LENDING_DIRECTORY,
  type LendingDirectory,
} from '#modules/lending/kernel/application/ports/lending-directory.port.js';
import type { StaffAlert, StaffAlerts } from '#modules/lending/kernel/application/ports/staff-alerts.port.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { USER_REPOSITORY, type UserContact, type UserRepository } from '#modules/users/domain/user.repository.js';
import {
  STAFF_EMAIL_LOG,
  STAFF_EMAIL_TEMPLATES,
  type StaffEmailLogRepository,
  type StaffEmailTemplateRepository,
} from './ports/staff-email.repositories.js';

/** More than this many people holding the right for one record: something is set up wrongly. */
const MAX_RECIPIENTS = 200;

/**
 * E-mails to lending staff about work waiting for them. The wording comes from
 * Notifications › Email, falling back to domain/staff-email-templates.ts. The
 * recipients are the active staff who hold the e-mail's permission and whose
 * provider and branch the record belongs to — the people who could act on it.
 * Every e-mail is logged per recipient, and so is one nobody could be sent.
 */
@Injectable()
export class StaffEmailAlerts implements StaffAlerts {
  private readonly logger = new Logger('StaffEmailAlerts');

  constructor(
    @Inject(STAFF_EMAIL_TEMPLATES) private readonly templates: StaffEmailTemplateRepository,
    @Inject(STAFF_EMAIL_LOG) private readonly log: StaffEmailLogRepository,
    @Inject(MAILER) private readonly mailer: Mailer,
    @Inject(USER_REPOSITORY) private readonly users: UserRepository,
    @Inject(PRINCIPAL_ATTRIBUTES) private readonly attributes: PrincipalAttributes,
    @Inject(LENDING_DIRECTORY) private readonly directory: LendingDirectory,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly access: StaffAccess,
    private readonly settings: LendingSettings,
  ) {}

  async send(alert: StaffAlert): Promise<number | null> {
    try {
      const definition = STAFF_EMAILS_BY_CODE.get(alert.template);
      if (!definition) throw new Error(`Unknown staff e-mail ${alert.template}`);
      const { providerId, borrowerId } = alert.about;
      const [saved, platform, borrower, provider, branchCode] = await Promise.all([
        this.templates.get(alert.template),
        this.settings.platformName(),
        alert.vars.borrower ? null : this.directory.borrower(borrowerId),
        alert.vars.provider ? null : this.directory.providerName(providerId),
        borrowerId ? this.directory.borrowerBranch(borrowerId) : null,
      ]);
      const vars: Record<string, string> = {
        platform: platform || 'SME Lending',
        ...(borrower ? { borrower: borrower.name || borrower.phoneNumber } : {}),
        ...(provider ? { provider } : {}),
        ...alert.vars,
      };
      const subject = staffEmailParagraphs(saved?.subject ?? definition.subject, vars).join(' ');
      const paragraphs = staffEmailParagraphs(saved?.body ?? definition.body, vars);
      const body = paragraphs.join('\n\n');
      const entry = {
        template: alert.template,
        subject,
        body,
        entity: alert.about.entity,
        entityId: alert.about.entityId,
        providerId,
        branchCode,
      };

      if (saved && !saved.active) {
        await this.log.record([
          { ...entry, recipient: '', recipientName: null, status: 'SKIPPED', error: 'This e-mail is switched off under SMS & email → Email.' },
        ]);
        return 0;
      }
      const recipients = await this.recipients(definition, alert.about);
      if (recipients.length === 0) {
        await this.log.record([
          {
            ...entry,
            recipient: '',
            recipientName: null,
            status: 'SKIPPED',
            error: 'Nobody who could act on it, for this provider and branch, has an active account.',
          },
        ]);
        return 0;
      }

      const website = await this.settings.websiteAddress(this.config.app.publicUrl);
      const action = { label: 'Open in the console', url: `${website}${alert.link}` };
      const outcomes = await Promise.all(
        recipients.map(async (person) => {
          let status: NotifyOutcome = 'SENT';
          let error: string | null = null;
          try {
            await this.mailer.send({ to: person.email, toName: person.fullName, subject, paragraphs, action });
          } catch (failure) {
            status = 'FAILED';
            error = failure instanceof Error ? failure.message : 'Unknown error';
          }
          return { ...entry, recipient: person.email, recipientName: person.fullName, status, error };
        }),
      );
      await this.log.record(outcomes);
      return outcomes.filter((o) => o.status === 'SENT').length;
    } catch (error) {
      this.logger.error({ err: error, template: alert.template }, 'Staff e-mail failed');
      return null;
    }
  }

  /**
   * Who could act on the record: active staff holding the permission, not
   * withheld from them, and not confined away from the record's provider or
   * branch — the same test the approval queue uses for its checkers.
   */
  private async recipients(definition: StaffEmailDefinition, about: StaffAlert['about']): Promise<UserContact[]> {
    const ids = await this.users.findActiveUserIds({ allPermissions: [definition.permission] }, MAX_RECIPIENTS);
    if (ids.length === 0) return [];
    const scope = await this.access.requestScope(
      about.borrowerId ? { providerId: about.providerId, borrowerId: about.borrowerId } : null,
    );
    const keys = this.attributes.scopingKeys();
    const slices = keys.flatMap((key) =>
      [scope[key] ?? []]
        .flat()
        .filter((value): value is string => Boolean(value))
        .map((value) => `${key}:${value}`),
    );
    const seeing: string[] = [];
    for (const id of ids) {
      const attributes = await this.attributes.resolve(id);
      if (this.attributes.withheld(attributes, definition.permission)) continue;
      const confined = keys.flatMap((key) => {
        const value = attributes[key];
        return value ? [value.split(',').map((v) => `${key}:${v}`)] : [];
      });
      if (confined.every((own) => own.some((slice) => slices.includes(slice)))) seeing.push(id);
    }
    return seeing.length ? this.users.findContacts(seeing) : [];
  }
}
