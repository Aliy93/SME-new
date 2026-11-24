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
import { DocumentTypesUseCases } from '../application/document-types.use-cases.js';
import { TaxesUseCases } from '../application/taxes.use-cases.js';
import {
  DocumentTypeDto,
  DocumentTypeSchema,
  DocumentTypeUpdateSchema,
  TaxDto,
  TaxSchema,
  TaxUpdateSchema,
} from './catalogue.dto.js';
import { documentTypeDto, taxDto } from './catalogue.mappers.js';

const alwaysGated = () => Promise.reject(new Error('This change always needs approval.'));

/** Taxes on new loans' charges, on every provider. Changes wait for a checker. */
@ApiTags('Lending — Taxes')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/taxes', version: '1' })
export class TaxesController extends BaseController {
  constructor(
    private readonly taxes: TaxesUseCases,
    @Inject(APPROVAL_GATE) private readonly approvals: ApprovalGate,
  ) {
    super();
  }

  @Get()
  @RequirePermissions(lp('taxes', 'read'))
  @ApiOperation({ summary: 'Tax rules' })
  @ApiEnvelope(200, 'Taxes', { type: 'array', items: TaxDto.ref })
  async list(): Promise<ApiResult<Array<ApiDto<typeof TaxDto>>>> {
    return this.ok((await this.taxes.list()).map(taxDto));
  }

  @Post()
  @HttpCode(202)
  @RequirePermissions(lp('taxes', 'create'))
  @ApiOperation({ summary: 'Request a new tax rule' })
  @ApiZodBody(TaxSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async create(
    @CurrentPrincipal() principal: Principal,
    @Body(zod(TaxSchema)) body: z.infer<typeof TaxSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    this.taxes.assertPlatformStaff(principal);
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.taxCreate,
      principal,
      payload: body,
      comment,
      execute: alwaysGated,
    });
    return this.gated(outcome, (result: string) => result);
  }

  @Patch(':id')
  @HttpCode(202)
  @RequirePermissions(lp('taxes', 'update'))
  @ApiOperation({ summary: 'Request a change to a tax rule (existing loans keep their tax)' })
  @ApiZodBody(TaxUpdateSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async update(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(TaxUpdateSchema)) body: z.infer<typeof TaxUpdateSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.taxUpdate,
      principal,
      payload: { id, ...body },
      comment,
      execute: alwaysGated,
    });
    return this.gated(outcome, (result: string) => result);
  }
}

/** The documents borrowers provide: the bank's, and each provider's own. */
@ApiTags('Lending — Document types')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/document-types', version: '1' })
export class DocumentTypesController extends BaseController {
  constructor(
    private readonly types: DocumentTypesUseCases,
    @Inject(APPROVAL_GATE) private readonly approvals: ApprovalGate,
  ) {
    super();
  }

  @Get()
  @RequirePermissions(lp('document-types', 'read'))
  @ApiOperation({ summary: 'Document types with their use' })
  @ApiEnvelope(200, 'Document types', { type: 'array', items: DocumentTypeDto.ref })
  async list(
    @CurrentPrincipal() principal: Principal,
  ): Promise<ApiResult<Array<ApiDto<typeof DocumentTypeDto>>>> {
    return this.ok((await this.types.list(principal)).map(documentTypeDto));
  }

  @Post()
  @HttpCode(202)
  @RequirePermissions(lp('document-types', 'create'))
  @ApiOperation({ summary: 'Request a new document type' })
  @ApiZodBody(DocumentTypeSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async create(
    @CurrentPrincipal() principal: Principal,
    @Body(zod(DocumentTypeSchema)) body: z.infer<typeof DocumentTypeSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    this.types.assertOwner(principal, body.scope, body.providerId);
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.documentTypeCreate,
      principal,
      payload: body,
      comment,
      execute: alwaysGated,
    });
    return this.gated(outcome, (result: string) => result);
  }

  @Patch(':id')
  @HttpCode(202)
  @RequirePermissions(lp('document-types', 'update'))
  @ApiOperation({ summary: 'Request a change to a document type' })
  @ApiZodBody(DocumentTypeUpdateSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async update(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(DocumentTypeUpdateSchema)) body: z.infer<typeof DocumentTypeUpdateSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.documentTypeUpdate,
      principal,
      payload: { id, ...body },
      comment,
      execute: alwaysGated,
    });
    return this.gated(outcome, (result: string) => result);
  }
}
