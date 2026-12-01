import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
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
import { ApiResult } from '#core/presentation/http/api-response.js';
import type { ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { ApprovalUseCases } from '#modules/approvals/application/approval.use-cases.js';
import { ApprovalTicketDto } from '#modules/approvals/presentation/approvals.controller.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { parseUserAmount } from '#modules/lending/domain/money.js';
import { assertWholeProvider, providerScopeOf } from '#modules/lending/kernel/application/staff-scope.js';
import { LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';
import { CATALOGUE_ACTIONS } from '../application/catalogue-approval.handlers.js';
import { DocumentTypesUseCases } from '../application/document-types.use-cases.js';
import { EligibilityListsUseCases } from '../application/eligibility-lists.use-cases.js';
import { ProductsUseCases } from '../application/products.use-cases.js';
import { ProvidersUseCases } from '../application/providers.use-cases.js';
import {
  ProductDto,
  ProductFormOptionsDto,
  ProductListItemDto,
  ProductSchema,
  ProductStatusSchema,
  ProductUpdateSchema,
  QuoteDto,
  QuoteSchema,
  TiersSchema,
} from './catalogue.dto.js';
import { productDto, productListItemDto } from './catalogue.mappers.js';

const alwaysGated = () => Promise.reject(new Error('Product changes always need approval.'));
const OptionsQuery = z.object({ providerId: LendingId.optional() });
/** What approval requests on a product are filed under. */
const PRODUCT_RESOURCE = 'LoanProduct';
const DRAFT_SAVED = 'Draft saved. Borrowers see the product once its activation is approved.';
/** A draft saved at once: 200, not the 202 of a change waiting for a checker. */
const draftSaved = (id: string) => new ApiResult<string | ApprovalTicket>(id, DRAFT_SAVED, undefined, 200);

/**
 * Loan products. Created and shaped as drafts without a checker (no borrower
 * sees a draft); activation waits for one, and so does every change to a live
 * product's pricing, rules or tiers. Loans already issued keep their own terms.
 */
@ApiTags('Lending — Products')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/products', version: '1' })
export class ProductsController extends BaseController {
  constructor(
    private readonly products: ProductsUseCases,
    private readonly providers: ProvidersUseCases,
    private readonly documentTypes: DocumentTypesUseCases,
    private readonly lists: EligibilityListsUseCases,
    @Inject(APPROVAL_GATE) private readonly approvals: ApprovalGate,
    private readonly approvalRequests: ApprovalUseCases,
  ) {
    super();
  }

  /**
   * Whether a change to this product applies at once: it is still a draft.
   * A draft whose activation is waiting for a checker is refused instead, so
   * what the checker approves is what goes live.
   */
  private async isOpenDraft(principal: Principal, id: string): Promise<boolean> {
    const product = await this.products.find(id);
    // Someone else's product is refused before anything is said about it.
    assertWholeProvider(principal, product.providerId, 'Product');
    if (product.status !== 'DRAFT') return false;
    if ((await this.approvalRequests.pendingOf(PRODUCT_RESOURCE, [id])).size) {
      throw new ApiError(409, 'This draft is waiting for approval to be activated. Withdraw the request to change it.');
    }
    return true;
  }

  @Get()
  @RequirePermissions(lp('products', 'read'))
  @ApiOperation({ summary: 'Products with their provider and loan counts' })
  @ApiEnvelope(200, 'Products', { type: 'array', items: ProductListItemDto.ref })
  async list(
    @CurrentPrincipal() principal: Principal,
  ): Promise<ApiResult<Array<ApiDto<typeof ProductListItemDto>>>> {
    return this.ok((await this.products.list(principal)).map(productListItemDto));
  }

  @Get('form-options')
  @RequirePermissions(lp('products', 'read'))
  @ApiOperation({ summary: 'Providers, documents and customer lists the product designer offers' })
  @ApiEnvelope(200, 'Options', ProductFormOptionsDto)
  async formOptions(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(OptionsQuery)) query: z.infer<typeof OptionsQuery>,
  ): Promise<ApiResult<ApiDto<typeof ProductFormOptionsDto>>> {
    const all = (await this.providers.list(principal)).map((i) => i.provider);
    const providers = query.providerId ? all.filter((p) => p.id === query.providerId) : all;
    const ids = providers.map((p) => p.id);
    const [docs, lists] = await Promise.all([
      this.documentTypes.productFormOptions(ids),
      Promise.all(ids.map((id) => this.lists.list(principal, id))),
    ]);
    return this.ok({
      providers: providers.map((p) => ({ id: p.id, name: p.name })),
      ...docs,
      lists: lists.flat().map((l) => ({ id: l.id, providerId: l.providerId, name: l.name, entryCount: l.entryCount })),
    });
  }

  @Get(':id')
  @RequirePermissions(lp('products', 'read'))
  @ApiOperation({ summary: 'One product with its tiers' })
  @ApiEnvelope(200, 'Product', ProductDto)
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof ProductDto>>> {
    return this.ok(productDto((await this.products.get(principal, id)).product));
  }

  @Post(':id/quote')
  @HttpCode(200)
  @RequirePermissions(lp('products', 'read'))
  @ApiOperation({ summary: 'What a loan of this amount would cost (same engine as a real loan)' })
  @ApiZodBody(QuoteSchema)
  @ApiEnvelope(200, 'Quote', QuoteDto)
  async quote(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(QuoteSchema)) body: z.infer<typeof QuoteSchema>,
  ): Promise<ApiResult<ApiDto<typeof QuoteDto>>> {
    const amount = parseUserAmount(body.amount);
    if (amount === null) throw new ApiError(400, 'Enter a valid amount.', 'amount');
    return this.ok(await this.products.quoteForStaff(principal, id, amount));
  }

  @Post()
  @HttpCode(201)
  @RequirePermissions(lp('products', 'create'))
  @ApiOperation({ summary: 'Create a product as a draft (its activation is what needs approval)' })
  @ApiZodBody(ProductSchema)
  @ApiEnvelope(201, 'Draft created; its id', { type: 'string' })
  async create(
    @CurrentPrincipal() principal: Principal,
    @Body(zod(ProductSchema)) body: z.infer<typeof ProductSchema>,
  ): Promise<ApiResult<string>> {
    const scope = providerScopeOf(principal);
    if (scope && body.providerId !== scope) throw new ApiError(404, 'Provider not found.');
    const product = await this.products.createDraft(principal, body);
    return this.ok(product.id, DRAFT_SAVED);
  }

  @Patch(':id')
  @HttpCode(202)
  @RequirePermissions(lp('products', 'update'))
  @ApiOperation({
    summary: 'Change pricing and rules: at once for a draft, by request for a live product (new loans only)',
  })
  @ApiZodBody(ProductUpdateSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval (or the draft id when saved at once)', ApprovalTicketDto)
  async update(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ProductUpdateSchema)) body: z.infer<typeof ProductUpdateSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    if (await this.isOpenDraft(principal, id)) {
      const { version, ...definition } = body;
      await this.products.reviseDraft(principal, id, version, definition);
      return draftSaved(id);
    }
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.productUpdate,
      principal,
      payload: { id, ...body },
      comment,
      execute: alwaysGated,
    });
    return this.gated(outcome, (result: string) => result);
  }

  @Post(':id/status')
  @HttpCode(202)
  @RequirePermissions(lp('products', 'update'))
  @ApiOperation({ summary: 'Request activation or deactivation' })
  @ApiZodBody(ProductStatusSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async status(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ProductStatusSchema)) body: z.infer<typeof ProductStatusSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.productStatus,
      principal,
      payload: { id, status: body.status },
      comment,
      execute: alwaysGated,
    });
    return this.gated(outcome, (result: string) => result);
  }

  @Put(':id/tiers')
  @HttpCode(202)
  @RequirePermissions(lp('products', 'update'))
  @ApiOperation({ summary: 'A new loan amount tier table: at once for a draft, by request for a live product' })
  @ApiZodBody(TiersSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval (or the draft id when saved at once)', ApprovalTicketDto)
  async tiers(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(TiersSchema)) body: z.infer<typeof TiersSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    if (await this.isOpenDraft(principal, id)) {
      await this.products.replaceDraftTiers(principal, id, body.tiers);
      return draftSaved(id);
    }
    const outcome = await this.approvals.submit({
      action: CATALOGUE_ACTIONS.productTiers,
      principal,
      payload: { id, tiers: body.tiers },
      comment,
      execute: alwaysGated,
    });
    return this.gated(outcome, (result: string) => result);
  }
}
