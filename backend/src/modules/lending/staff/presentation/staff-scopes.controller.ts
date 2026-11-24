import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { Principal } from '#core/application/security/principal.js';
import { BaseController } from '#core/presentation/base.controller.js';
import { ApiEnvelope, ApiStandardErrors } from '#core/presentation/decorators/api-docs.decorators.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import { apiSchema, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import {
  AuthenticatedOnly,
  RequirePermissions,
} from '#modules/authorization/presentation/authorization.decorators.js';
import { LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';
import { StaffScopesUseCases } from '../application/staff-scopes.use-cases.js';

const StaffScopeDto = apiSchema(
  'LendingStaffScope',
  z.object({ userId: z.string(), providerId: z.string().nullable(), providerName: z.string().nullable() }),
);

const UserId = z.string().trim().min(1).max(64);
const ListQuery = z.object({
  userIds: z
    .string()
    .max(8000)
    .default('')
    .transform((v) => [...new Set(v.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 200)),
});
const AssignSchema = z.strictObject({ providerId: LendingId.nullable() });

/**
 * The lending provider a staff account is confined to (none: platform staff).
 * Part of managing users, so it takes AppCore's user permissions.
 */
@ApiTags('Lending — Staff')
@ApiStandardErrors()
@Controller({ path: 'lending/staff-scopes', version: '1' })
export class StaffScopesController extends BaseController {
  constructor(private readonly scopes: StaffScopesUseCases) {
    super();
  }

  @Get()
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'Provider scopes of the given users (comma-separated ids)' })
  @ApiEnvelope(200, 'Scopes', { type: 'array', items: StaffScopeDto.ref })
  async list(
    @Query(zod(ListQuery)) query: z.infer<typeof ListQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof StaffScopeDto>>>> {
    return this.ok(await this.scopes.list(query.userIds));
  }

  @Get('me')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'The provider the signed-in member works for (none: platform staff)' })
  @ApiEnvelope(200, 'Scope', StaffScopeDto)
  async mine(@CurrentPrincipal() principal: Principal): Promise<ApiResult<ApiDto<typeof StaffScopeDto>>> {
    return this.ok(await this.scopes.mine(principal));
  }

  @Get(':userId')
  @RequirePermissions('users:read')
  @ApiOperation({ summary: "A user's provider scope" })
  @ApiEnvelope(200, 'Scope', StaffScopeDto)
  async get(@Param('userId', zod(UserId)) userId: string): Promise<ApiResult<ApiDto<typeof StaffScopeDto>>> {
    return this.ok(await this.scopes.get(userId));
  }

  @Put(':userId')
  @RequirePermissions('users:update')
  @ApiOperation({ summary: 'Confine a user to one provider, or clear it (their sessions end)' })
  @ApiZodBody(AssignSchema)
  @ApiEnvelope(200, 'Scope', StaffScopeDto)
  async assign(
    @CurrentPrincipal() principal: Principal,
    @Param('userId', zod(UserId)) userId: string,
    @Body(zod(AssignSchema)) body: z.infer<typeof AssignSchema>,
  ): Promise<ApiResult<ApiDto<typeof StaffScopeDto>>> {
    return this.ok(await this.scopes.assign(principal, userId, body.providerId));
  }
}
