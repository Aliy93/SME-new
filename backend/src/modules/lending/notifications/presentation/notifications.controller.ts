import { Body, Controller, Get, Param, Patch, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { Principal } from '#core/application/security/principal.js';
import { createPage } from '#core/domain/pagination.js';
import { BaseController } from '#core/presentation/base.controller.js';
import { ApiAuth, ApiEnvelope, ApiStandardErrors } from '#core/presentation/decorators/api-docs.decorators.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import { apiSchema, isoDateTime, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { NotificationsUseCases } from '../application/notifications.use-cases.js';

export const NotificationTemplateDto = apiSchema(
  'LendingNotificationTemplate',
  z.object({
    code: z.string(),
    name: z.string(),
    trigger: z.string(),
    placeholders: z.array(z.string()),
    bodyEn: z.string(),
    bodyAm: z.string(),
    active: z.boolean(),
    defaultEn: z.string(),
    defaultAm: z.string(),
    updatedAt: isoDateTime().nullable(),
  }),
);

export const NotificationLogDto = apiSchema(
  'LendingNotificationLog',
  z.object({
    id: z.string(),
    recipient: z.string(),
    template: z.string(),
    body: z.string(),
    status: z.string(),
    error: z.string().nullable(),
    entity: z.string().nullable(),
    entityId: z.string().nullable(),
    createdAt: isoDateTime(),
  }),
);

export const NotificationSummaryDto = apiSchema(
  'LendingNotificationSummary',
  z.object({
    since: z.string(),
    counts: z.object({ SENT: z.int(), FAILED: z.int(), SKIPPED: z.int() }),
    smsConfigured: z.boolean(),
    enabled: z.boolean(),
    language: z.string(),
  }),
);

const TemplateUpdateSchema = z.strictObject({
  bodyEn: z.string().max(2000).optional(),
  bodyAm: z.string().max(2000).nullish(),
  active: z.boolean().optional(),
});

const LogQuery = z.object({
  status: z.enum(['SENT', 'FAILED', 'SKIPPED']).optional(),
  template: z.string().trim().max(60).optional(),
  phone: z.string().trim().max(20).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

/** Borrower SMS: templates (platform staff) and the delivery log. */
@ApiTags('Lending — Notifications')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/notifications', version: '1' })
export class NotificationsController extends BaseController {
  constructor(private readonly notifications: NotificationsUseCases) {
    super();
  }

  @Get('summary')
  @RequirePermissions(lp('notifications', 'read'))
  @ApiOperation({ summary: 'Messages sent, failed and skipped in the last 30 days; SMS set-up' })
  @ApiEnvelope(200, 'Summary', NotificationSummaryDto)
  async summary(
    @CurrentPrincipal() principal: Principal,
  ): Promise<ApiResult<ApiDto<typeof NotificationSummaryDto>>> {
    return this.ok(await this.notifications.summary(principal));
  }

  @Get('templates')
  @RequirePermissions(lp('notifications.templates', 'read'))
  @ApiOperation({ summary: 'Borrower message templates, with their default wording' })
  @ApiEnvelope(200, 'Templates', { type: 'array', items: NotificationTemplateDto.ref })
  async templates(): Promise<ApiResult<Array<ApiDto<typeof NotificationTemplateDto>>>> {
    return this.ok(await this.notifications.templateList());
  }

  @Patch('templates/:code')
  @RequirePermissions(lp('notifications.templates', 'update'))
  @ApiOperation({ summary: 'Change a message: wording (en/am) or on/off. Applies at once.' })
  @ApiZodBody(TemplateUpdateSchema)
  @ApiEnvelope(200, 'Saved')
  async updateTemplate(
    @CurrentPrincipal() principal: Principal,
    @Param('code', zod(z.string().trim().max(60))) code: string,
    @Body(zod(TemplateUpdateSchema)) body: z.infer<typeof TemplateUpdateSchema>,
  ): Promise<ApiResult<null>> {
    const { message } = await this.notifications.updateTemplate(principal, code, body);
    return this.empty(message);
  }

  @Get('logs')
  @RequirePermissions(lp('notifications.logs', 'read'))
  @ApiOperation({ summary: 'Delivery log (paginated, filterable)' })
  @ApiEnvelope(200, 'Log', NotificationLogDto, true)
  async logs(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(LogQuery)) query: z.infer<typeof LogQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof NotificationLogDto>>>> {
    const { rows, total } = await this.notifications.logs(
      principal,
      {
        status: query.status,
        template: query.template,
        recipient: query.phone,
        from: query.from ? new Date(`${query.from}T00:00:00Z`) : undefined,
        to: query.to ? new Date(`${query.to}T23:59:59.999Z`) : undefined,
      },
      query.page,
      query.pageSize,
    );
    return this.paginated(createPage(rows, total, query), (r) => ({
      id: r.id,
      recipient: r.recipient,
      template: r.template,
      body: r.body,
      status: r.status,
      error: r.error,
      entity: r.entity,
      entityId: r.entityId,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
