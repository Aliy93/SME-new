import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import {
  APPROVAL_GATE,
  type ApprovalGate,
  type ApprovalTicket,
} from '#core/application/ports/approval.port.js';
import type { Principal } from '#core/application/security/principal.js';
import { BaseController } from '#core/presentation/base.controller.js';
import { ApiAuth, ApiEnvelope, ApiStandardErrors } from '#core/presentation/decorators/api-docs.decorators.js';
import { ApiChangeReason, ChangeReason } from '#core/presentation/decorators/change-reason.decorator.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import type { ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { ApprovalTicketDto } from '#modules/approvals/presentation/approvals.controller.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';
import { CATALOGUE_ACTIONS } from '../application/catalogue-approval.handlers.js';
import { ProvidersUseCases } from '../application/providers.use-cases.js';
import {
  ProviderDetailDto,
  ProviderCreateSchema,
  ProviderListItemDto,
  ProviderUpdateSchema,
  TermsSchema,
} from './catalogue.dto.js';
import { providerDto } from './catalogue.mappers.js';

const alwaysGated = () => Promise.reject(new Error('Provider changes always need approval.'));

/** Lenders on the platform. Every change waits for a checker. */
@ApiTags('Lending — Providers')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/providers', version: '1' })
export class ProvidersController extends BaseController {
  constructor(
    private readonly providers: ProvidersUseCases,
    @Inject(APPROVAL_GATE) private readonly approvals: ApprovalGate,
  ) {
    super();
  }

  @Get()
  @RequirePermissions(lp('providers', 'read'))
  @ApiOperation({ summary: 'Providers, with product count and fund balances' })
  @ApiEnvelope(200, 'Providers', { type: 'array', items: ProviderListItemDto.ref })
  async list(
    @CurrentPrincipal() principal: Principal,
  ): Promise<ApiResult<Array<ApiDto<typeof ProviderListItemDto>>>> {
    const items = await this.providers.list(principal);
    return this.ok(items.map((i) => ({ ...providerDto(i.provider), figures: i.figures })));
  }

  @Get(':id')
  @RequirePermissions(lp('providers', 'read'))
  @ApiOperation({ summary: 'One provider: products, recent terms, fund position' })
  @ApiEnvelope(200, 'Provider', ProviderDetailDto)
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof ProviderDetailDto>>> {
    const view = await this.providers.get(principal, id);
    return this.ok({
      provider: providerDto(view.provider),
      products: view.products,
      terms: view.terms.map((t) => ({
        id: t.id,
        version: t.version,
        content: t.content,
        isActive: t.isActive,
        publishedAt: t.publishedAt.toISOString(),
      })),
      funds: view.funds,
    });
  }

  @Post()
  @HttpCode(202)
  @RequirePermissions(lp('providers', 'create'))
  @ApiOperation({ summary: 'Request a new provider, with its initial capital if given (created once approved)' })
  @ApiZodBody(ProviderCreateSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async create(
    @CurrentPrincipal() principal: Principal,
    @Body(zod(ProviderCreateSchema)) body: z.infer<typeof ProviderCreateSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.providerCreate,
      principal,
      payload: body,
      comment,
      execute: alwaysGated,
    });
    return this.gated(outcome, (id: string) => id);
  }

  @Patch(':id')
  @HttpCode(202)
  @RequirePermissions(lp('providers', 'update'))
  @ApiOperation({ summary: 'Request a change to a provider' })
  @ApiZodBody(ProviderUpdateSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async update(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ProviderUpdateSchema)) body: z.infer<typeof ProviderUpdateSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.providerUpdate,
      principal,
      payload: { id, ...body },
      comment,
      execute: alwaysGated,
    });
    return this.gated(outcome, (result: string) => result);
  }

  @Post(':id/terms')
  @HttpCode(202)
  @RequirePermissions(lp('providers', 'update'))
  @ApiOperation({ summary: 'Request a new version of the terms & conditions' })
  @ApiZodBody(TermsSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async publishTerms(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(TermsSchema)) body: z.infer<typeof TermsSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.termsPublish,
      principal,
      payload: { providerId: id, content: body.content },
      comment,
      execute: alwaysGated,
    });
    return this.gated(outcome, (result: string) => result);
  }
}
