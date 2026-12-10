import { Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '#config/app-config.js';
import { APP_CONFIG } from '#config/config.module.js';
import { MAIL_TRANSPORT, type MailTransport } from '#core/application/ports/mail.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import {
  checkStaffEmailText,
  MAX_STAFF_EMAIL_BODY,
  MAX_STAFF_EMAIL_SUBJECT,
  STAFF_EMAIL_DEFINITIONS,
  STAFF_EMAILS_BY_CODE,
  staffEmailPlaceholders,
} from '#modules/lending/domain/staff-email-templates.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { isConfined } from '#modules/lending/kernel/application/staff-scope.js';
import {
  STAFF_EMAIL_LOG,
  STAFF_EMAIL_TEMPLATES,
  type StaffEmailLogFilter,
  type StaffEmailLogRepository,
  type StaffEmailTemplateRepository,
} from './ports/staff-email.repositories.js';

export interface StaffEmailTemplateView {
  code: string;
  name: string;
  trigger: string;
  recipients: string;
  placeholders: string[];
  subject: string;
  body: string;
  active: boolean;
  defaultSubject: string;
  defaultBody: string;
  updatedAt: string | null;
}

const RECENT_DAYS = 30;

/**
 * The e-mails lending staff are sent: their wording (editable by platform
 * staff, applied at once and audited with the previous text) and the delivery
 * log, which provider and branch staff see for their own book only.
 */
@Injectable()
export class StaffEmailsUseCases {
  constructor(
    @Inject(STAFF_EMAIL_TEMPLATES) private readonly templates: StaffEmailTemplateRepository,
    @Inject(STAFF_EMAIL_LOG) private readonly log: StaffEmailLogRepository,
    @Inject(MAIL_TRANSPORT) private readonly transport: MailTransport,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: LendingAuditTrail,
    private readonly access: StaffAccess,
  ) {}

  async templateList(): Promise<StaffEmailTemplateView[]> {
    const saved = new Map((await this.templates.all()).map((row) => [row.code, row]));
    return STAFF_EMAIL_DEFINITIONS.map((definition) => {
      const row = saved.get(definition.code);
      return {
        code: definition.code,
        name: definition.name,
        trigger: definition.trigger,
        recipients: definition.recipients,
        placeholders: staffEmailPlaceholders(definition),
        subject: row?.subject ?? definition.subject,
        body: row?.body ?? definition.body,
        active: row?.active ?? true,
        defaultSubject: definition.subject,
        defaultBody: definition.body,
        updatedAt: row?.updatedAt.toISOString() ?? null,
      };
    });
  }

  async updateTemplate(
    principal: Principal,
    code: string,
    changes: { subject?: string; body?: string; active?: boolean },
  ): Promise<{ message: string }> {
    if (isConfined(principal)) {
      throw new ApiError(403, 'Staff e-mails are shared by every provider and can only be changed by platform staff.');
    }
    const definition = STAFF_EMAILS_BY_CODE.get(code);
    if (!definition) throw new ApiError(404, 'E-mail not found.');

    const saved = await this.templates.get(code);
    const current = {
      subject: saved?.subject ?? definition.subject,
      body: saved?.body ?? definition.body,
      active: saved?.active ?? true,
    };
    const next = { ...current };
    if (changes.subject !== undefined) {
      const problem = checkStaffEmailText(definition, changes.subject, 'The subject', MAX_STAFF_EMAIL_SUBJECT);
      if (problem) throw new ApiError(400, problem, 'subject');
      next.subject = changes.subject.trim();
    }
    if (changes.body !== undefined) {
      const problem = checkStaffEmailText(definition, changes.body, 'The text', MAX_STAFF_EMAIL_BODY);
      if (problem) throw new ApiError(400, problem, 'body');
      next.body = changes.body.trim();
    }
    if (changes.active !== undefined) next.active = changes.active;

    const changed = (Object.keys(next) as Array<keyof typeof next>).filter((key) => next[key] !== current[key]);
    if (changed.length === 0) return { message: 'Nothing changed.' };

    await this.templates.save(code, next, principal.userId);
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'STAFF_EMAIL_TEMPLATE_UPDATED',
      entity: 'StaffEmailTemplate',
      entityId: code,
      details: {
        changed,
        previous: Object.fromEntries(changed.map((key) => [key, current[key]])),
        values: Object.fromEntries(changed.map((key) => [key, next[key]])),
      },
    });
    return {
      message:
        changed.length === 1 && changed[0] === 'active'
          ? `${definition.name} ${next.active ? 'switched on' : 'switched off'}.`
          : `${definition.name} saved.`,
    };
  }

  async logs(
    principal: Principal,
    filter: Omit<StaffEmailLogFilter, 'providerId' | 'branches'>,
    page: number,
    pageSize: number,
  ) {
    return this.log.page(
      {
        ...filter,
        ...(await this.access.scopeOf(principal)),
        template: filter.template && STAFF_EMAILS_BY_CODE.has(filter.template) ? filter.template : undefined,
      },
      page,
      pageSize,
    );
  }

  async summary(principal: Principal) {
    const since = new Date(Date.now() - RECENT_DAYS * 86_400_000);
    const counts = await this.log.statusCounts(since, await this.access.scopeOf(principal));
    return {
      since: since.toISOString().slice(0, 10),
      counts: { SENT: counts.SENT ?? 0, FAILED: counts.FAILED ?? 0, SKIPPED: counts.SKIPPED ?? 0 },
      // The development transport only writes e-mails to the server log.
      emailConfigured: this.transport.name !== 'log',
      // Where links open until a website address is set.
      serverAddress: this.config.app.publicUrl,
    };
  }
}
