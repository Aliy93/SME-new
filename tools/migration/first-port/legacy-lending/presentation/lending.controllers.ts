import { All, Controller, Req } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import type { Principal } from '#core/application/security/principal.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import { Public } from '#core/presentation/decorators/metadata.decorators.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import { AuthenticatedOnly } from '#modules/authorization/presentation/authorization.decorators.js';
import { EndpointDispatcher } from './endpoint-dispatcher.js';
import { StaffContextService } from './staff-context.service.js';

/**
 * Lending API (`/api/v1/lending/...`). Three doors, three kinds of caller:
 *
 *   /lending/admin/*   staff — AppCore session (JWT) + lending module permission
 *   /lending/app/*     borrowers — the BFF's service identity + a borrower session token
 *   /lending/cron/*, /lending/payment/*   machines — the BFF's service identity + the
 *                      endpoint's own secret or signature check
 *
 * Every call arrives from the BFF with AppCore's signed service identity; the
 * browser, the payment gateway and the scheduler never reach the backend
 * directly. The endpoints themselves live in `presentation/endpoints/**`.
 */

@ApiExcludeController()
@AuthenticatedOnly()
@Controller({ path: 'lending/admin', version: '1' })
export class LendingAdminController {
  constructor(
    private readonly dispatcher: EndpointDispatcher,
    private readonly staff: StaffContextService,
  ) {}

  /**
   * Any signed-in staff member reaches the dispatcher; it then requires the
   * `read` right on the endpoint's lending module (deny by default), and the
   * endpoint checks the specific action.
   */
  @All('*path')
  async handle(
    @Req() req: Request,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ApiResult<unknown>> {
    return this.dispatcher.run('admin', req, await this.staff.resolve(principal));
  }
}

@ApiExcludeController()
@Public()
@Controller({ path: 'lending/app', version: '1' })
export class LendingBorrowerController {
  constructor(private readonly dispatcher: EndpointDispatcher) {}

  /** No staff token: each endpoint verifies the borrower session itself (`requireBorrower`). */
  @All('*path')
  handle(@Req() req: Request): Promise<ApiResult<unknown>> {
    return this.dispatcher.run('app', req);
  }
}

@ApiExcludeController()
@Public()
@Controller({ path: 'lending', version: '1' })
export class LendingMachineController {
  constructor(private readonly dispatcher: EndpointDispatcher) {}

  /** Scheduled maintenance; the endpoint compares `x-cron-secret` in constant time. */
  @All('cron/*path')
  cron(@Req() req: Request): Promise<ApiResult<unknown>> {
    return this.dispatcher.run('cron', req);
  }

  /** Payment gateway callback; the endpoint verifies the gateway's signature. */
  @All('payment/*path')
  payment(@Req() req: Request): Promise<ApiResult<unknown>> {
    return this.dispatcher.run('payment', req);
  }
}
