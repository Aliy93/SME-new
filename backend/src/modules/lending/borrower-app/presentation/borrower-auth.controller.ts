import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
  UseInterceptors,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { BaseController } from '#core/presentation/base.controller.js';
import { ApiEnvelope, ApiStandardErrors } from '#core/presentation/decorators/api-docs.decorators.js';
import { Public } from '#core/presentation/decorators/metadata.decorators.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import type { ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { parseEthiopianMobile } from '#modules/lending/domain/format.js';
import { LendingEnvironment } from '#modules/lending/kernel/application/lending-environment.js';
import {
  BORROWER_SESSIONS,
  type BorrowerSessions,
} from '#modules/lending/kernel/application/ports/borrower-sessions.port.js';
import {
  LENDING_RATE_LIMITS,
  type LendingRateLimits,
} from '#modules/lending/kernel/application/ports/lending-rate-limits.port.js';
import { BorrowerSignIn } from '#modules/lending/borrowers/application/borrower-sign-in.service.js';
import { BorrowerAppUseCases } from '../application/borrower-app.use-cases.js';
import { BrandingDto, ConnectSchema, SignInDto, TestLoginSchema } from './borrower-app.dto.js';
import {
  BorrowerSessionInterceptor,
  changeBorrowerSession,
  clientAddress,
  clientMeta,
  enforceLimit,
  presentedSession,
  reachSessions,
} from './borrower-session.guard.js';

/**
 * Borrower sign-in, through the BFF (which carries AppCore's service
 * identity): the super-app token exchange, the development test sign-in, and
 * sign-out. Every session is a borrower session — never a staff one.
 */
@ApiTags('Lending — Borrower app')
@ApiStandardErrors()
@Public()
@UseInterceptors(BorrowerSessionInterceptor)
@Controller({ path: 'lending/app', version: '1' })
export class BorrowerAuthController extends BaseController {
  constructor(
    private readonly signIn: BorrowerSignIn,
    private readonly app: BorrowerAppUseCases,
    private readonly environment: LendingEnvironment,
    @Inject(LENDING_RATE_LIMITS) private readonly limits: LendingRateLimits,
    @Inject(BORROWER_SESSIONS) private readonly sessions: BorrowerSessions,
  ) {
    super();
  }

  @Get('branding')
  @ApiOperation({ summary: 'Platform name, logo, support phone; whether test sign-in is on' })
  @ApiEnvelope(200, 'Branding', BrandingDto)
  async branding(): Promise<ApiResult<ApiDto<typeof BrandingDto>>> {
    return this.ok(await this.app.branding());
  }

  @Post('auth/connect')
  @HttpCode(200)
  @ApiOperation({ summary: 'Exchange a super-app token for a borrower session (the session comes back in meta.borrowerSession)' })
  @ApiZodBody(ConnectSchema)
  @ApiEnvelope(200, 'Signed in', SignInDto)
  async connect(
    @Body(zod(ConnectSchema)) body: z.infer<typeof ConnectSchema>,
    @Headers('x-lending-authorization') forwarded: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof SignInDto>>> {
    await enforceLimit(this.limits, res, 'sessionExchange', clientAddress());
    const token = body.superAppToken || forwarded || '';
    const result = await reachSessions(this.signIn.connect(token, clientMeta()));
    changeBorrowerSession(req, result.session);
    return this.ok({ isNew: result.isNew, isTest: false, expiresAt: result.session.expiresAt.toISOString() });
  }

  @Post('auth/test-login')
  @HttpCode(200)
  @ApiOperation({ summary: 'Development sign-in by phone number (ALLOW_TEST_LOGIN; never in production)' })
  @ApiZodBody(TestLoginSchema)
  @ApiEnvelope(200, 'Signed in', SignInDto)
  async testLogin(
    @Body(zod(TestLoginSchema)) body: z.infer<typeof TestLoginSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof SignInDto>>> {
    if (!this.environment.testLoginEnabled) {
      throw new ApiError(403, 'Test sign-in is not enabled on this environment.');
    }
    await enforceLimit(this.limits, res, 'testLogin', clientAddress());
    const phone = parseEthiopianMobile(body.phone);
    if (!phone) throw new ApiError(400, 'Enter an Ethiopian mobile number, such as 0911223344.', 'phone');
    const result = await reachSessions(
      this.signIn.testLogin(phone, body.fullName?.slice(0, 100) || null, clientMeta()),
    );
    changeBorrowerSession(req, result.session);
    return this.ok({ isNew: result.isNew, isTest: true, expiresAt: result.session.expiresAt.toISOString() });
  }

  @Post('auth/logout')
  @HttpCode(200)
  @ApiOperation({ summary: 'End the borrower session, at once (the BFF drops its cookie)' })
  @ApiEnvelope(200, 'Signed out')
  async logout(@Req() req: Request): Promise<ApiResult<null>> {
    await reachSessions(this.sessions.end(presentedSession(req)));
    changeBorrowerSession(req, null);
    return this.empty('Signed out.');
  }
}
