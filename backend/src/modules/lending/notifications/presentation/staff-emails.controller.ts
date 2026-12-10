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
import { StaffEmailsUseCases } from '../application/staff-emails.use-cases.js';

export const StaffEmailTemplateDto = apiSchema(
  'LendingStaffEmailTemplate',
  z.object({
    code: z.string(),
    name: z.string(),
    trigger: z.string(),
    recipients: z.string(),
    placeholders: z.array(z.string()),
    subject: z.string(),
    body: z.string(),
    active: z.boolean(),
    defaultSubject: z.string(),
    defaultBody: z.string(),
    updatedAt: isoDateTime().nullable(),
  }),
);

export const StaffEmailLogDto = apiSchema(
  'LendingStaffEmailLog',
  z.object({
    id: z.string(),
    recipient: z.string(),
    recipientName: z.string().nullable(),
    template: z.string(),
    subject: z.string(),
    body: z.string(),
    status: z.string(),
    error: z.string().nullable(),
    entity: z.string().nullable(),
    entityId: z.string().nullable(),
    createdAt: isoDateTime(),
  }),
);

export const StaffEmailSummaryDto = apiSchema(
  'LendingStaffEmailSummary',
  z.object({
    since: z.string(),
    counts: z.object({ SENT: z.int(), FAILED: z.int(), SKIPPED: z.int() }),
    emailConfigured: z.boolean(),
    /** The server's own address, which e-mail links open at while the website address setting is empty. */
    serverAddress: z.string(),
  }),
);

const TemplateUpdateSchema = z.strictObject({
  subject: z.string().max(400).optional(),
  body: z.string().max(4000).optional(),
  active: z.boolean().optional(),
});

const LogQuery = z.object({
  status: z.enum(['SENT', 'FAILED', 'SKIPPED']).optional(),
  template: z.string().trim().max(60).optional(),
  recipient: z.string().trim().max(254).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

/** E-mails to lending staff about work waiting for them: templates (platform staff) and the delivery log. */
@ApiTags('Lending — Notifications')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/notifications/email', version: '1' })
export class StaffEmailsController extends BaseController {
  constructor(private readonly emails: StaffEmailsUseCases) {
    super();
  }

  @Get('summary')
  @RequirePermissions(lp('notifications', 'read'))
  @ApiOperation({ summary: 'Staff e-mails sent, failed and skipped in the last 30 days; e-mail set-up' })
  @ApiEnvelope(200, 'Summary', StaffEmailSummaryDto)
  async summary(
    @CurrentPrincipal() principal: Principal,
  ): Promise<ApiResult<ApiDto<typeof StaffEmailSummaryDto>>> {
    return this.ok(await this.emails.summary(principal));
  }

  @Get('templates')
  @RequirePermissions(lp('notifications.templates', 'read'))
  @ApiOperation({ summary: 'Staff e-mail templates, with who receives each and its default wording' })
  @ApiEnvelope(200, 'Templates', { type: 'array', items: StaffEmailTemplateDto.ref })
  async templates(): Promise<ApiResult<Array<ApiDto<typeof StaffEmailTemplateDto>>>> {
    return this.ok(await this.emails.templateList());
  }

  @Patch('templates/:code')
  @RequirePermissions(lp('notifications.templates', 'update'))
  @ApiOperation({ summary: 'Change a staff e-mail: subject, text or on/off. Applies at once.' })
  @ApiZodBody(TemplateUpdateSchema)
  @ApiEnvelope(200, 'Saved')
  async updateTemplate(
    @CurrentPrincipal() principal: Principal,
    @Param('code', zod(z.string().trim().max(60))) code: string,
    @Body(zod(TemplateUpdateSchema)) body: z.infer<typeof TemplateUpdateSchema>,
  ): Promise<ApiResult<null>> {
    const { message } = await this.emails.updateTemplate(principal, code, body);
    return this.empty(message);
  }

  @Get('logs')
  @RequirePermissions(lp('notifications.logs', 'read'))
  @ApiOperation({ summary: 'Staff e-mail delivery log (paginated, filterable)' })
  @ApiEnvelope(200, 'Log', StaffEmailLogDto, true)
  async logs(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(LogQuery)) query: z.infer<typeof LogQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof StaffEmailLogDto>>>> {
    const { rows, total } = await this.emails.logs(
      principal,
      {
        status: query.status,
        template: query.template,
        recipient: query.recipient,
        from: query.from ? new Date(`${query.from}T00:00:00Z`) : undefined,
        to: query.to ? new Date(`${query.to}T23:59:59.999Z`) : undefined,
      },
      query.page,
      query.pageSize,
    );
    return this.paginated(createPage(rows, total, query), (r) => ({
      id: r.id,
      recipient: r.recipient,
      recipientName: r.recipientName,
      template: r.template,
      subject: r.subject,
      body: r.body,
      status: r.status,
      error: r.error,
      entity: r.entity,
      entityId: r.entityId,
      createdAt: r.createdAt.toISOString(),
    }));
  }
}
