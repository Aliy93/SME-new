import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalTicket,
} from '#core/application/ports/approval.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { createPage } from '#core/domain/pagination.js';
import { BaseController } from '#core/presentation/base.controller.js';
import { ApiAuth, ApiEnvelope, ApiStandardErrors } from '#core/presentation/decorators/api-docs.decorators.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import { apiSchema, isoDateTime, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { ApprovalUseCases } from '#modules/approvals/application/approval.use-cases.js';
import { ApprovalTicketDto } from '#modules/approvals/presentation/approvals.controller.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { dayToIso, isoToDay } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { staffActorOf } from '#modules/lending/kernel/application/actor.js';
import { isoDate, LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';
import { BorrowersUseCases } from '#modules/lending/borrowers/application/borrowers.use-cases.js';
import { CAMPAIGN_RESOURCE, CAMPAIGN_START_ACTION } from '../application/campaign-approval.handlers.js';
import type { CampaignDetails, CampaignRecord } from '../application/ports/campaign.repository.js';
import { SmsCampaigns } from '../application/sms-campaigns.use-cases.js';
import {
  AUDIENCE_GROUPS,
  CAMPAIGN_PURPOSES,
  CAMPAIGN_STATUSES,
  MAX_CAMPAIGN_LENGTH,
  RECIPIENT_STATUSES,
} from '../domain/campaign.js';

const purpose = z.enum(CAMPAIGN_PURPOSES);
const status = z.enum(CAMPAIGN_STATUSES);
const recipientStatus = z.enum(RECIPIENT_STATUSES);
const AudienceSchema = z.strictObject({
  group: z.enum(AUDIENCE_GROUPS),
  productId: LendingId.nullish(),
  days: z.int().min(1).max(365).nullish(),
});
const DetailsSchema = z.strictObject({
  name: z.string().trim().min(3).max(120),
  purpose,
  providerId: LendingId.nullish(),
  audience: AudienceSchema,
  bodyEn: z.string().trim().min(5).max(MAX_CAMPAIGN_LENGTH),
  bodyAm: z.string().trim().min(5).max(MAX_CAMPAIGN_LENGTH),
  startOn: isoDate,
});
const ReviseSchema = DetailsSchema.extend({ version: z.int().min(1) });
const PageQuery = z.object({
  status: status.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const RecipientsQuery = PageQuery.extend({ status: recipientStatus.optional() });
const ConsentSchema = z.strictObject({ accepts: z.boolean() });

const Counts = z.object({
  QUEUED: z.int(),
  SENDING: z.int(),
  SENT: z.int(),
  FAILED: z.int(),
  SKIPPED: z.int(),
  UNKNOWN: z.int(),
});
export const SmsCampaignDto = apiSchema(
  'LendingSmsCampaign',
  z.object({
    id: z.string(),
    name: z.string(),
    purpose,
    providerId: z.string().nullable(),
    providerName: z.string().nullable(),
    audience: z.object({
      group: z.enum(AUDIENCE_GROUPS),
      productId: z.string().nullable(),
      days: z.int().nullable(),
    }),
    bodyEn: z.string(),
    bodyAm: z.string(),
    startOn: z.string(),
    status,
    version: z.int(),
    createdBy: z.string(),
    approvedBy: z.string().nullable(),
    approvedAt: isoDateTime().nullable(),
    completedAt: isoDateTime().nullable(),
    createdAt: isoDateTime(),
    counts: Counts,
    pendingApprovalId: z.string().nullable(),
  }),
);
const Parts = z.object({ chars: z.int(), parts: z.int(), unicode: z.boolean() });
export const CampaignPreviewDto = apiSchema(
  'LendingSmsCampaignPreview',
  z.object({
    recipients: z.int(),
    optedOut: z.int(),
    language: z.enum(['en', 'am']),
    dailyLimit: z.int(),
    days: z.int(),
    smsConfigured: z.boolean(),
    english: Parts,
    amharic: Parts,
    sample: z.array(z.object({ name: z.string().nullable(), phone: z.string(), message: z.string() })),
  }),
);
export const CampaignRecipientDto = apiSchema(
  'LendingSmsCampaignRecipient',
  z.object({
    id: z.string(),
    borrowerId: z.string(),
    fullName: z.string().nullable(),
    phoneNumber: z.string(),
    status: recipientStatus,
    error: z.string().nullable(),
    sentAt: isoDateTime().nullable(),
  }),
);
const OffersDto = apiSchema('LendingBorrowerOffers', z.object({ accepts: z.boolean() }));
const CreatedDto = apiSchema('LendingSmsCampaignCreated', z.object({ id: z.string() }));

const detailsOf = (b: z.infer<typeof DetailsSchema>): CampaignDetails => ({
  name: b.name,
  purpose: b.purpose,
  providerId: b.providerId ?? null,
  audience: { group: b.audience.group, productId: b.audience.productId ?? null, days: b.audience.days ?? null },
  bodyEn: b.bodyEn,
  bodyAm: b.bodyAm,
  startDay: isoToDay(b.startOn),
});
const toDto = (c: CampaignRecord, pending: string | null): ApiDto<typeof SmsCampaignDto> => ({
  id: c.id,
  name: c.name,
  purpose: c.purpose,
  providerId: c.providerId,
  providerName: c.providerName,
  audience: c.audience,
  bodyEn: c.bodyEn,
  bodyAm: c.bodyAm,
  startOn: dayToIso(c.startDay),
  status: c.status,
  version: c.version,
  createdBy: c.createdBy,
  approvedBy: c.approvedBy,
  approvedAt: c.approvedAt?.toISOString() ?? null,
  completedAt: c.completedAt?.toISOString() ?? null,
  createdAt: c.createdAt.toISOString(),
  counts: c.counts,
  pendingApprovalId: pending,
});

/** SMS campaigns to groups of borrowers. */
@ApiTags('Lending — Campaigns')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/campaigns', version: '1' })
export class CampaignsController extends BaseController {
  constructor(
    private readonly campaigns: SmsCampaigns,
    private readonly approvals: ApprovalUseCases,
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
  ) {
    super();
  }

  @Get()
  @RequirePermissions(lp('notifications.campaigns', 'read'))
  @ApiOperation({ summary: 'Campaigns with how far each has got (paginated)' })
  @ApiEnvelope(200, 'Campaigns', SmsCampaignDto, true)
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(PageQuery)) query: z.infer<typeof PageQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof SmsCampaignDto>>>> {
    const { rows, total } = await this.campaigns.page(
      principal,
      query.status,
      (query.page - 1) * query.pageSize,
      query.pageSize,
    );
    const pending = await this.approvals.pendingOf(CAMPAIGN_RESOURCE, rows.map((r) => r.id));
    return this.paginated(createPage(rows, total, query), (c) => toDto(c, pending.get(c.id) ?? null));
  }

  @Post('preview')
  @HttpCode(200)
  @RequirePermissions(lp('notifications.campaigns', 'create'))
  @ApiOperation({ summary: 'Who would get a message and what it would say, before anything is saved' })
  @ApiZodBody(DetailsSchema)
  @ApiEnvelope(200, 'Preview', CampaignPreviewDto)
  async preview(
    @CurrentPrincipal() principal: Principal,
    @Body(zod(DetailsSchema)) body: z.infer<typeof DetailsSchema>,
  ): Promise<ApiResult<ApiDto<typeof CampaignPreviewDto>>> {
    return this.ok(await this.campaigns.preview(principal, detailsOf(body)));
  }

  @Post()
  @RequirePermissions(lp('notifications.campaigns', 'create'))
  @ApiOperation({ summary: 'Save a campaign as a draft' })
  @ApiZodBody(DetailsSchema)
  @ApiEnvelope(201, 'Draft', CreatedDto)
  async create(
    @CurrentPrincipal() principal: Principal,
    @Body(zod(DetailsSchema)) body: z.infer<typeof DetailsSchema>,
  ): Promise<ApiResult<ApiDto<typeof CreatedDto>>> {
    return this.ok({ id: await this.campaigns.create(principal, detailsOf(body)) }, 'Draft saved.');
  }

  @Get(':id')
  @RequirePermissions(lp('notifications.campaigns', 'read'))
  @ApiOperation({ summary: 'One campaign' })
  @ApiEnvelope(200, 'Campaign', SmsCampaignDto)
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof SmsCampaignDto>>> {
    const campaign = await this.campaigns.find(principal, id);
    const pending = await this.approvals.pendingOf(CAMPAIGN_RESOURCE, [id]);
    return this.ok(toDto(campaign, pending.get(id) ?? null));
  }

  @Put(':id')
  @RequirePermissions(lp('notifications.campaigns', 'update'))
  @ApiOperation({ summary: 'Change a draft nobody is deciding on' })
  @ApiZodBody(ReviseSchema)
  @ApiEnvelope(200, 'Saved')
  async revise(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ReviseSchema)) body: z.infer<typeof ReviseSchema>,
  ): Promise<ApiResult<null>> {
    if ((await this.approvals.pendingOf(CAMPAIGN_RESOURCE, [id])).size) {
      throw new ApiError(409, 'This campaign is waiting for approval. Withdraw the request to change it.');
    }
    await this.campaigns.revise(principal, id, body.version, detailsOf(body));
    return this.empty('Draft saved.');
  }

  @Get(':id/recipients')
  @RequirePermissions(lp('notifications.campaigns', 'read'))
  @ApiOperation({ summary: 'The people of a started campaign and what became of their message (paginated)' })
  @ApiEnvelope(200, 'Recipients', CampaignRecipientDto, true)
  async recipients(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Query(zod(RecipientsQuery)) query: z.infer<typeof RecipientsQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof CampaignRecipientDto>>>> {
    const { rows, total } = await this.campaigns.recipients(
      principal,
      id,
      query.status,
      (query.page - 1) * query.pageSize,
      query.pageSize,
    );
    return this.paginated(createPage(rows, total, query), (r) => ({ ...r, sentAt: r.sentAt?.toISOString() ?? null }));
  }

  @Post(':id/submit')
  @HttpCode(202)
  @RequirePermissions(lp('notifications.campaigns', 'create'))
  @ApiOperation({ summary: 'Ask for a campaign to be started (always needs approval)' })
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async submit(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const campaign = await this.campaigns.find(principal, id);
    const outcome = await this.gate.submit({
      action: CAMPAIGN_START_ACTION,
      principal,
      payload: { campaignId: id, version: campaign.version },
      comment: null,
      execute: () => Promise.reject(new Error('Campaigns always need approval.')),
    });
    return this.gated(outcome, () => '');
  }

  @Post(':id/pause')
  @HttpCode(200)
  @RequirePermissions(lp('notifications.campaigns', 'update'))
  @ApiOperation({ summary: 'Stop sending for now (at once)' })
  @ApiEnvelope(200, 'Paused')
  async pause(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<null>> {
    await this.campaigns.pause(principal, id);
    return this.empty('Campaign paused.');
  }

  @Post(':id/resume')
  @HttpCode(200)
  @RequirePermissions(lp('notifications.campaigns', 'update'))
  @ApiOperation({ summary: 'Go on sending what was approved' })
  @ApiEnvelope(200, 'Resumed')
  async resume(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<null>> {
    await this.campaigns.resume(principal, id);
    return this.empty('Campaign resumed.');
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions(lp('notifications.campaigns', 'update'))
  @ApiOperation({ summary: 'Give a campaign up: nobody else is written to' })
  @ApiEnvelope(200, 'Cancelled')
  async cancel(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<null>> {
    await this.campaigns.cancel(principal, id);
    return this.empty('Campaign cancelled.');
  }
}

/** Whether a borrower accepts offers by SMS, as staff record it for someone who asks the branch. */
@ApiTags('Lending — Campaigns')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/borrowers', version: '1' })
export class BorrowerOffersController extends BaseController {
  constructor(
    private readonly campaigns: SmsCampaigns,
    private readonly borrowers: BorrowersUseCases,
  ) {
    super();
  }

  @Get(':id/offers')
  @RequirePermissions(lp('borrowers', 'read'))
  @ApiOperation({ summary: 'Whether a borrower accepts offers by SMS' })
  @ApiEnvelope(200, 'Offers', OffersDto)
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof OffersDto>>> {
    await this.borrowers.find(principal, id);
    return this.ok({ accepts: await this.campaigns.acceptsOffers(id) });
  }

  @Put(':id/offers')
  @RequirePermissions(lp('borrowers', 'update'))
  @ApiOperation({ summary: 'Record that a borrower wants, or does not want, offers by SMS' })
  @ApiZodBody(ConsentSchema)
  @ApiEnvelope(200, 'Recorded')
  async set(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ConsentSchema)) body: z.infer<typeof ConsentSchema>,
  ): Promise<ApiResult<null>> {
    await this.borrowers.find(principal, id);
    await this.campaigns.setOffers(id, body.accepts, staffActorOf(principal));
    return this.empty(body.accepts ? 'Offers by SMS switched on.' : 'Offers by SMS switched off.');
  }
}
