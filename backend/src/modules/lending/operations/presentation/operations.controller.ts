import { Body, Controller, Headers, HttpCode, Inject, Post, Res } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import type { Principal } from '#core/application/security/principal.js';
import { BaseController } from '#core/presentation/base.controller.js';
import { ApiEnvelope, ApiStandardErrors } from '#core/presentation/decorators/api-docs.decorators.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import { Public } from '#core/presentation/decorators/metadata.decorators.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import { apiSchema, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { dayToIso } from '#modules/lending/domain/business-date.js';
import { LendingEnvironment } from '#modules/lending/kernel/application/lending-environment.js';
import {
  LENDING_RATE_LIMITS,
  type LendingRateLimits,
} from '#modules/lending/kernel/application/ports/lending-rate-limits.port.js';
import { SECRET_COMPARER, type SecretComparer } from '#modules/lending/kernel/application/ports/secret-comparer.port.js';
import { WalletPayments } from '#modules/lending/servicing/application/wallet-payments.service.js';
import { clientAddress, clientMeta, enforceLimit } from '#modules/lending/borrower-app/presentation/borrower-session.guard.js';
import { LendingMaintenance } from '../application/lending-maintenance.service.js';

const MaintenanceSummaryDto = apiSchema(
  'LendingMaintenanceSummary',
  z.object({
    businessDate: z.string(),
    expiredPayments: z.int(),
    disbursements: z
      .object({
        markedUnknown: z.int(),
        /** Interrupted payout requests, the loan booked until reconciliation. */
        bookedUnconfirmed: z.int(),
        attempted: z.int(),
        results: z.record(z.string(), z.int()),
        paused: z.boolean(),
      })
      .nullable(),
    accrual: z
      .object({ processed: z.int(), posted: z.int(), failed: z.int(), nplFlagged: z.int() })
      .nullable(),
    reminders: z.int().nullable(),
    /** Borrowers told an installment that fell due yesterday is overdue; null when not due yet. */
    overdueNotices: z.int().nullable(),
    documentReminders: z.int().nullable(),
    receiptsRemoved: z.int().nullable(),
    branchesAsked: z.int().nullable(),
    skipped: z.string().optional(),
  }),
);

const AccrualRunDto = apiSchema(
  'LendingAccrualRun',
  z.object({
    toDay: z.string(),
    processed: z.int(),
    posted: z.int(),
    failed: z.int(),
    nplFlagged: z.int(),
    interest: z.int(),
    penalty: z.int(),
    tax: z.int(),
    errors: z.array(z.object({ loanId: z.string(), message: z.string() })),
  }),
);

const CallbackBody = z.record(z.string(), z.unknown());
const CallbackAnswerDto = apiSchema(
  'LendingPaymentCallbackAnswer',
  z.object({ httpStatus: z.int(), message: z.string() }),
);

/**
 * Lending operations: the scheduled maintenance pass (for deployments that
 * drive it from outside), the payment gateway's callback, and the manual
 * accrual run for platform finance staff.
 */
@ApiTags('Lending — Operations')
@ApiStandardErrors()
@Controller({ path: 'lending', version: '1' })
export class OperationsController extends BaseController {
  constructor(
    private readonly maintenance: LendingMaintenance,
    private readonly payments: WalletPayments,
    private readonly environment: LendingEnvironment,
    @Inject(SECRET_COMPARER) private readonly secrets: SecretComparer,
    @Inject(LENDING_RATE_LIMITS) private readonly limits: LendingRateLimits,
  ) {
    super();
  }

  @Post('cron/tick')
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'One maintenance pass (x-cron-secret; closed when CRON_SECRET is not set)' })
  @ApiHeader({ name: 'x-cron-secret', required: true })
  @ApiEnvelope(200, 'Maintenance summary', MaintenanceSummaryDto)
  async tick(
    @Headers('x-cron-secret') presented: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof MaintenanceSummaryDto>>> {
    await enforceLimit(this.limits, res, 'cronTick', clientAddress());
    const secret = this.environment.cronSecret;
    if (!secret || !this.secrets.matches(presented ?? null, secret)) throw new ApiError(403, 'Forbidden');
    return this.ok(await this.maintenance.run());
  }

  /**
   * The super-app payment gateway's callback, forwarded by the BFF (the
   * gateway's Authorization header arrives as x-lending-authorization). The
   * gateway reads `{ message }` and the status code: the BFF answers it with
   * the `httpStatus` and `message` returned here.
   */
  // payment-callback: the path the previous SME deployment registered with the gateway.
  @Post(['payment/callback', 'payment-callback'])
  @Public()
  @HttpCode(200)
  @ApiOperation({ summary: 'Payment gateway callback (the answer for the gateway is in the data)' })
  @ApiEnvelope(200, 'Answer for the gateway', CallbackAnswerDto)
  async paymentCallback(
    @Body(zod(CallbackBody)) body: z.infer<typeof CallbackBody>,
    @Headers('x-lending-authorization') authorization: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApiResult<ApiDto<typeof CallbackAnswerDto>>> {
    await enforceLimit(this.limits, res, 'paymentCallback', clientAddress(), 'Too many requests.');
    return this.ok(await this.payments.callback(body, authorization ?? null, clientMeta()));
  }

  @Post('accounting/accruals')
  @RequirePermissions(lp('accounting', 'update'))
  @HttpCode(200)
  @ApiOperation({ summary: 'Accrue every active loan to today (platform finance staff)' })
  @ApiEnvelope(200, 'Accrual run', AccrualRunDto)
  async accrue(@CurrentPrincipal() principal: Principal): Promise<ApiResult<ApiDto<typeof AccrualRunDto>>> {
    const result = await this.maintenance.accrueAs(principal);
    return this.ok(
      { ...result, toDay: dayToIso(result.toDay) },
      `Accrued ${result.processed} loan(s); ${result.posted} journal(s) posted${result.failed ? `, ${result.failed} failed` : ''}.`,
    );
  }
}
