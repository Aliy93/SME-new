import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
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
import { ApiChangeReason, ChangeReason } from '#core/presentation/decorators/change-reason.decorator.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import type { ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { ApprovalTicketDto } from '#modules/approvals/presentation/approvals.controller.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { dayToIso } from '#modules/lending/domain/business-date.js';
import { LOAN_STATUSES } from '#modules/lending/domain/types.js';
import {
  amountText,
  dayRange,
  formBoolean,
  LendingId,
  reason,
  reference,
} from '#modules/lending/kernel/presentation/lending-dto.js';
import { SERVICING_ACTIONS } from '../application/servicing-approval.handlers.js';
import { ServicingUseCases } from '../application/servicing.use-cases.js';
import {
  LoanDetailDto,
  LoanListItemDto,
  loanViewDto,
  repaymentDto,
  RepaymentRowDto,
  RepaymentTotalsDto,
} from './servicing.dto.js';

const LoansQuery = z.object({
  status: z.enum(LOAN_STATUSES).optional(),
  providerId: LendingId.optional(),
  borrowerId: LendingId.optional(),
  overdue: formBoolean.optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const ManualRepaymentSchema = z.strictObject({
  amount: amountText,
  reference,
  note: z.string().trim().max(500).optional(),
});
const WriteOffSchema = z.strictObject({ reason });
const RefundSchema = z.strictObject({ amount: amountText, reference });
const ReverseSchema = z.strictObject({ reason });
const RepaymentsQuery = z
  .object({
    channel: z.enum(['SUPERAPP', 'MANUAL', 'TEST']).optional(),
    status: z.enum(['POSTED', 'FAILED', 'REVERSED']).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .and(dayRange());

const gatedOnly = () => Promise.reject(new Error('This always needs approval.'));

/**
 * Loans on the books. Money movements on a loan (manual repayment, write-off,
 * refund, reversal) are requests a second person must approve.
 */
@ApiTags('Lending — Loans')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending', version: '1' })
export class LoansController extends BaseController {
  constructor(
    private readonly servicing: ServicingUseCases,
    @Inject(APPROVAL_GATE) private readonly approvals: ApprovalGate,
  ) {
    super();
  }

  @Get('loans')
  @RequirePermissions(lp('loans', 'read'))
  @ApiOperation({ summary: 'Loans (filters: status, provider, borrower, overdue, search)' })
  @ApiEnvelope(200, 'Loans', LoanListItemDto, true)
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(LoansQuery)) query: z.infer<typeof LoansQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof LoanListItemDto>>>> {
    const { rows, total } = await this.servicing.loans(
      principal,
      {
        status: query.status,
        providerId: query.providerId,
        borrowerId: query.borrowerId,
        overdue: query.overdue,
        search: query.q,
      },
      query.page,
      query.pageSize,
    );
    return this.paginated(createPage(rows, total, query), (l) => ({
      id: l.id,
      loanNumber: l.loanNumber,
      status: l.status,
      principal: l.principal,
      outstanding: l.outstanding,
      daysPastDue: l.daysPastDue,
      borrower: l.borrower,
      productName: l.productName,
      providerName: l.providerName,
      disbursementDate: l.disbursementDay === null ? null : dayToIso(l.disbursementDay),
      maturityDate: l.maturityDay === null ? null : dayToIso(l.maturityDay),
      createdAt: l.createdAt.toISOString(),
    }));
  }

  @Get('loans/:id')
  @RequirePermissions(lp('loans', 'read'))
  @ApiOperation({ summary: "A loan with today's position, repayments, disbursements and journals" })
  @ApiEnvelope(200, 'Loan', LoanDetailDto)
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof LoanDetailDto>>> {
    const { view, context } = await this.servicing.loan(principal, id);
    return this.ok({
      view: loanViewDto(view),
      borrower: context.borrower,
      application: context.application,
      repayments: context.repayments.map(repaymentDto),
      disbursements: context.disbursements.map((d) => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
        completedAt: d.completedAt?.toISOString() ?? null,
      })),
      journals: context.journals.map((j) => ({
        id: j.id,
        journalNo: j.journalNo,
        businessDate: dayToIso(j.businessDay),
        type: j.type,
        description: j.description,
        total: j.total,
        lines: j.lines,
      })),
    });
  }

  @Post('loans/:id/repayments')
  @HttpCode(202)
  @RequirePermissions(lp('repayments', 'create'))
  @ApiOperation({ summary: 'Record a manual repayment for approval' })
  @ApiZodBody(ManualRepaymentSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async manualRepayment(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ManualRepaymentSchema)) body: z.infer<typeof ManualRepaymentSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: SERVICING_ACTIONS.manualRepayment,
      principal,
      payload: { loanId: id, ...body },
      comment,
      execute: gatedOnly,
    });
    return this.gated(outcome, (receiptNo: string) => receiptNo);
  }

  @Post('loans/:id/write-off')
  @HttpCode(202)
  @RequirePermissions(lp('loans', 'update'))
  @ApiOperation({ summary: 'Request a write-off' })
  @ApiZodBody(WriteOffSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async writeOff(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(WriteOffSchema)) body: z.infer<typeof WriteOffSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: SERVICING_ACTIONS.writeOff,
      principal,
      payload: { loanId: id, reason: body.reason },
      comment,
      execute: gatedOnly,
    });
    return this.gated(outcome, (journalNo: string) => journalNo);
  }

  @Post('loans/:id/refund')
  @HttpCode(202)
  @RequirePermissions(lp('loans', 'update'))
  @ApiOperation({ summary: 'Request an overpayment refund' })
  @ApiZodBody(RefundSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async refund(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(RefundSchema)) body: z.infer<typeof RefundSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: SERVICING_ACTIONS.refund,
      principal,
      payload: { loanId: id, ...body },
      comment,
      execute: gatedOnly,
    });
    return this.gated(outcome, (journalNo: string) => journalNo);
  }

  @Get('repayments')
  @RequirePermissions(lp('repayments', 'read'))
  @ApiOperation({ summary: 'Repayments and failed wallet payments in a date range' })
  @ApiEnvelope(200, 'Repayments', RepaymentRowDto, true)
  async repayments(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RepaymentsQuery)) query: z.infer<typeof RepaymentsQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof RepaymentRowDto>>>> {
    const result = await this.servicing.repayments(
      principal,
      { from: query.from, to: query.to, channel: query.channel, status: query.status },
      query.page,
      query.pageSize,
    );
    return this.paginated(
      createPage(result.rows, result.repaymentCount + result.failedCount, query),
      (r) => ({ ...r, at: r.at.toISOString(), valueDate: dayToIso(r.valueDay) }),
    );
  }

  @Get('repayments/totals')
  @RequirePermissions(lp('repayments', 'read'))
  @ApiOperation({ summary: 'Counts and the posted total for the same range and filters' })
  @ApiEnvelope(200, 'Totals', RepaymentTotalsDto)
  async repaymentTotals(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RepaymentsQuery)) query: z.infer<typeof RepaymentsQuery>,
  ): Promise<ApiResult<ApiDto<typeof RepaymentTotalsDto>>> {
    const result = await this.servicing.repayments(
      principal,
      { from: query.from, to: query.to, channel: query.channel, status: query.status },
      1,
      1,
    );
    return this.ok({ repaymentCount: result.repaymentCount, failedCount: result.failedCount, posted: result.posted });
  }

  @Post('repayments/:id/reverse')
  @HttpCode(202)
  @RequirePermissions(lp('repayments', 'update'))
  @ApiOperation({ summary: 'Request the reversal of a posted repayment' })
  @ApiZodBody(ReverseSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async reverse(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ReverseSchema)) body: z.infer<typeof ReverseSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: SERVICING_ACTIONS.reverseRepayment,
      principal,
      payload: { repaymentId: id, reason: body.reason },
      comment,
      execute: gatedOnly,
    });
    return this.gated(outcome, (journalNo: string) => journalNo);
  }
}
