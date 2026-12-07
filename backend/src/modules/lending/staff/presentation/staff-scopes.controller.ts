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
import { branchCode, LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';
import { StaffScopesUseCases } from '../application/staff-scopes.use-cases.js';

const StaffScopeDto = apiSchema(
  'LendingStaffScope',
  z.object({
    userId: z.string(),
    providerId: z.string().nullable(),
    providerName: z.string().nullable(),
    /** Branches and districts; none: every branch. */
    units: z.array(
      z.object({ kind: z.enum(['BRANCH', 'DISTRICT']), code: z.string(), name: z.string().nullable() }),
    ),
  }),
);
const StaffUnitsDto = apiSchema(
  'LendingStaffUnits',
  z.object({
    branches: z.array(
      z.object({ code: z.string(), name: z.string(), district: z.string().nullable(), active: z.boolean() }),
    ),
    districts: z.array(z.object({ code: z.string(), name: z.string() })),
    /** The providers a person may be confined to (for users:read, without the lending catalogue). */
    providers: z.array(z.object({ id: z.string(), name: z.string() })),
  }),
);

const UserId = z.string().trim().min(1).max(64);
const Locale = z.string().trim().max(10).optional();
const LocaleQuery = z.object({ locale: Locale });
const ListQuery = z.object({
  locale: Locale,
  userIds: z
    .string()
    .max(8000)
    .default('')
    .transform((v) => [...new Set(v.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 200)),
});
const AssignSchema = z.strictObject({ providerId: LendingId.nullable() });
const UnitsSchema = z.strictObject({
  units: z
    .array(z.strictObject({ kind: z.enum(['BRANCH', 'DISTRICT']), code: branchCode }))
    .max(500),
});

/**
 * The lending provider, branches and districts a staff account is confined to
 * (none: platform staff). Part of managing users, so it takes AppCore's user
 * permissions.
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
  @ApiOperation({ summary: 'Scopes of the given users (comma-separated ids)' })
  @ApiEnvelope(200, 'Scopes', { type: 'array', items: StaffScopeDto.ref })
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ListQuery)) query: z.infer<typeof ListQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof StaffScopeDto>>>> {
    return this.ok(await this.scopes.list(principal, query.userIds, query.locale));
  }

  @Get('me')
  @AuthenticatedOnly()
  @ApiOperation({ summary: 'The provider and branches the signed-in member works for (none: platform staff)' })
  @ApiEnvelope(200, 'Scope', StaffScopeDto)
  async mine(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(LocaleQuery)) query: z.infer<typeof LocaleQuery>,
  ): Promise<ApiResult<ApiDto<typeof StaffScopeDto>>> {
    return this.ok(await this.scopes.mine(principal, query.locale));
  }

  @Get('units')
  @RequirePermissions('users:read')
  @ApiOperation({ summary: 'The branches, districts and providers a user may be confined to' })
  @ApiEnvelope(200, 'Branches, districts and providers', StaffUnitsDto)
  async units(
    @Query(zod(LocaleQuery)) query: z.infer<typeof LocaleQuery>,
  ): Promise<ApiResult<ApiDto<typeof StaffUnitsDto>>> {
    return this.ok(await this.scopes.units(query.locale));
  }

  @Get(':userId')
  @RequirePermissions('users:read')
  @ApiOperation({ summary: "A user's provider, branches and districts" })
  @ApiEnvelope(200, 'Scope', StaffScopeDto)
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('userId', zod(UserId)) userId: string,
    @Query(zod(LocaleQuery)) query: z.infer<typeof LocaleQuery>,
  ): Promise<ApiResult<ApiDto<typeof StaffScopeDto>>> {
    return this.ok(await this.scopes.get(principal, userId, query.locale));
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

  @Put(':userId/units')
  @RequirePermissions('users:update')
  @ApiOperation({ summary: 'Confine a user to branches and districts, or clear them (their sessions end)' })
  @ApiZodBody(UnitsSchema)
  @ApiEnvelope(200, 'Scope', StaffScopeDto)
  async assignUnits(
    @CurrentPrincipal() principal: Principal,
    @Param('userId', zod(UserId)) userId: string,
    @Body(zod(UnitsSchema)) body: z.infer<typeof UnitsSchema>,
  ): Promise<ApiResult<ApiDto<typeof StaffScopeDto>>> {
    return this.ok(await this.scopes.assignUnits(principal, userId, body.units));
  }
}
