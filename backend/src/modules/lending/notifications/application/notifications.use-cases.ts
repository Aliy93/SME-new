import { Inject, Injectable } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { normalizePhone } from '#modules/lending/domain/format.js';
import {
  allowedPlaceholders,
  checkTemplateBody,
  TEMPLATE_DEFINITIONS,
  TEMPLATES_BY_CODE,
} from '#modules/lending/domain/notification-templates.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import { SMS_GATEWAY, type SmsGateway } from '#core/application/ports/sms.port.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { isConfined } from '#modules/lending/kernel/application/staff-scope.js';
import {
  NOTIFICATION_LOG,
  NOTIFICATION_TEMPLATES,
  type LogFilter,
  type NotificationLogRepository,
  type TemplateRepository,
} from './ports/notification.repositories.js';

export interface TemplateView {
  code: string;
  name: string;
  trigger: string;
  placeholders: string[];
  bodyEn: string;
  bodyAm: string;
  active: boolean;
  defaultEn: string;
  defaultAm: string;
  updatedAt: string | null;
}

const RECENT_DAYS = 30;

/**
 * Borrower messages: their wording (English and Amharic, editable by platform
 * staff, applied at once and audited with the previous text) and the delivery
 * log, which provider and branch staff see for their own borrowers only.
 */
@Injectable()
export class NotificationsUseCases {
  constructor(
    @Inject(NOTIFICATION_TEMPLATES) private readonly templates: TemplateRepository,
    @Inject(NOTIFICATION_LOG) private readonly log: NotificationLogRepository,
    @Inject(SMS_GATEWAY) private readonly sms: SmsGateway,
    private readonly settings: LendingSettings,
    private readonly audit: LendingAuditTrail,
    private readonly access: StaffAccess,
  ) {}

  async templateList(): Promise<TemplateView[]> {
    const saved = new Map((await this.templates.all()).map((row) => [row.code, row]));
    return TEMPLATE_DEFINITIONS.map((definition) => {
      const row = saved.get(definition.code);
      return {
        code: definition.code,
        name: definition.name,
        trigger: definition.trigger,
        // Every one a message may use, {platform} included, as the check on saving allows.
        placeholders: allowedPlaceholders(definition),
        bodyEn: row?.bodyEn ?? definition.bodyEn,
        bodyAm: row ? (row.bodyAm ?? '') : definition.bodyAm,
        active: row?.active ?? true,
        defaultEn: definition.bodyEn,
        defaultAm: definition.bodyAm,
        updatedAt: row?.updatedAt.toISOString() ?? null,
      };
    });
  }

  async updateTemplate(
    principal: Principal,
    code: string,
    changes: { bodyEn?: string; bodyAm?: string | null; active?: boolean },
  ): Promise<{ message: string }> {
    if (isConfined(principal)) {
      throw new ApiError(
        403,
        'Message templates are shared by every provider and can only be changed by platform staff.',
      );
    }
    const definition = TEMPLATES_BY_CODE.get(code);
    if (!definition) throw new ApiError(404, 'Template not found.');

    const saved = await this.templates.get(code);
    const current = {
      bodyEn: saved?.bodyEn ?? definition.bodyEn,
      bodyAm: saved ? saved.bodyAm : definition.bodyAm,
      active: saved?.active ?? true,
    };
    const next = { ...current };

    if (changes.bodyEn !== undefined) {
      const problem = checkTemplateBody(definition, changes.bodyEn, 'The English message');
      if (problem) throw new ApiError(400, problem, 'bodyEn');
      next.bodyEn = changes.bodyEn.trim();
    }
    if (changes.bodyAm !== undefined) {
      const text = (changes.bodyAm ?? '').trim();
      if (text) {
        const problem = checkTemplateBody(definition, text, 'The Amharic message');
        if (problem) throw new ApiError(400, problem, 'bodyAm');
      }
      next.bodyAm = text || null;
    }
    if (changes.active !== undefined) next.active = changes.active;

    const changed = (Object.keys(next) as Array<keyof typeof next>).filter((key) => next[key] !== current[key]);
    if (changed.length === 0) return { message: 'Nothing changed.' };

    await this.templates.save(code, next, principal.userId);
    await this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'NOTIFICATION_TEMPLATE_UPDATED',
      entity: 'NotificationTemplate',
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
    filter: Omit<LogFilter, 'providerId' | 'branches'>,
    page: number,
    pageSize: number,
  ) {
    const phone = filter.recipient?.trim();
    return this.log.page(
      {
        ...filter,
        ...(await this.access.scopeOf(principal)),
        template: filter.template && TEMPLATES_BY_CODE.has(filter.template) ? filter.template : undefined,
        recipient: phone ? normalizePhone(phone) || phone : undefined,
      },
      page,
      pageSize,
    );
  }

  async summary(principal: Principal) {
    const since = new Date(Date.now() - RECENT_DAYS * 86_400_000);
    const [counts, enabled, language] = await Promise.all([
      this.log.statusCounts(since, await this.access.scopeOf(principal)),
      this.settings.notificationsEnabled(),
      this.settings.smsLanguage(),
    ]);
    return {
      since: since.toISOString().slice(0, 10),
      counts: { SENT: counts.SENT ?? 0, FAILED: counts.FAILED ?? 0, SKIPPED: counts.SKIPPED ?? 0 },
      smsConfigured: this.sms.configured,
      enabled,
      language,
    };
  }
}
