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
import { dayToIso, isoToDay } from '#modules/lending/domain/business-date.js';
import { PAYMENT_SOURCES } from '#modules/lending/domain/payment-reference.js';
import { LOAN_STATUSES } from '#modules/lending/domain/types.js';
import { binaryFile, LendingFileDto, type LendingFile } from '#modules/lending/kernel/presentation/lending-file.dto.js';
import {
  amountText,
  dayRange,
  formBoolean,
  isoDate,
  LendingId,
  ReceiptFile,
  reason,
  reference,
} from '#modules/lending/kernel/presentation/lending-dto.js';
import { RepaymentEvidence } from '../application/repayment-evidence.service.js';
import { SERVICING_ACTIONS } from '../application/servicing-approval.handlers.js';
import { ServicingUseCases } from '../application/servicing.use-cases.js';
import {
  EvidenceDto,
  LoanDetailDto,
  LoanListItemDto,
  loanViewDto,
  PaymentDateDto,
  RepaymentRowDto,
  RepaymentTotalsDto,
  staffRepaymentDto,
  UnbookedPaymentDto,
  unbookedPaymentDto,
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
  source: z.enum(PAYMENT_SOURCES),
  paidOn: isoDate,
  evidenceId: LendingId.nullish(),
  note: z.string().trim().max(500).optional(),
});
const SettlePaymentSchema = z.strictObject({
  amount: amountText,
  reference,
  paidOn: isoDate,
  note: z.string().trim().max(500).optional(),
});
const ReceiptSchema = z.strictObject({ file: ReceiptFile });
const PaymentDateQuery = z.object({ date: isoDate });
const UnbookedQuery = z.object({
  status: z.enum(['PENDING', 'EXPIRED', 'FAILED']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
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
    private readonly evidence: RepaymentEvidence,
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
    const { view, context, evidence } = await this.servicing.loan(principal, id);
    return this.ok({
      view: loanViewDto(view),
      borrower: context.borrower,
      application: context.application,
      repayments: context.repayments.map((r) => staffRepaymentDto(r, evidence.get(r.id) ?? null)),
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

  @Get('loans/:id/payment-date')
  @RequirePermissions(lp('repayments', 'create'))
  @ApiOperation({ summary: 'What the loan owed on a day, and how far back a payment may be dated' })
  @ApiEnvelope(200, 'Owed on the day', PaymentDateDto)
  async paymentDate(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Query(zod(PaymentDateQuery)) query: z.infer<typeof PaymentDateQuery>,
  ): Promise<ApiResult<ApiDto<typeof PaymentDateDto>>> {
    return this.ok(await this.servicing.paymentDate(principal, id, isoToDay(query.date)));
  }

  @Post('loans/:id/repayment-evidence')
  @HttpCode(201)
  @RequirePermissions(lp('repayments', 'create'))
  @ApiOperation({ summary: 'Upload the receipt or bank slip of a manual repayment (base64 file)' })
  @ApiZodBody(ReceiptSchema)
  @ApiEnvelope(201, 'Uploaded', EvidenceDto)
  async uploadEvidence(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ReceiptSchema)) body: z.infer<typeof ReceiptSchema>,
  ): Promise<ApiResult<ApiDto<typeof EvidenceDto>>> {
    const record = await this.evidence.upload(principal, id, body.file);
    return this.ok({ id: record.id, fileName: record.fileName, mimeType: record.mimeType, sizeBytes: record.sizeBytes });
  }

  @Get('repayment-evidence/:id')
  @RequirePermissions(lp('repayments', 'read'))
  @ApiOperation({ summary: 'The receipt or bank slip behind a manual repayment' })
  @ApiEnvelope(200, 'File', LendingFileDto)
  async evidenceFile(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<LendingFile>> {
    const { record, bytes } = await this.evidence.read(principal, id);
    return this.ok(binaryFile(record.fileName, record.mimeType, bytes));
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

  @Get('payments/unbooked')
  @RequirePermissions(lp('repayments', 'read'))
  @ApiOperation({ summary: 'Wallet payments that are not on their loan (never confirmed, refused, or with another amount)' })
  @ApiEnvelope(200, 'Payments', UnbookedPaymentDto, true)
  async unbookedPayments(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(UnbookedQuery)) query: z.infer<typeof UnbookedQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof UnbookedPaymentDto>>>> {
    const { rows, total } = await this.servicing.unbookedPayments(
      principal,
      { status: query.status, search: query.q },
      query.page,
      query.pageSize,
    );
    return this.paginated(createPage(rows, total, query), unbookedPaymentDto);
  }

  @Post('payments/:id/settle')
  @HttpCode(202)
  @RequirePermissions(lp('repayments', 'create'))
  @ApiOperation({ summary: 'Request the booking of a wallet payment from the bank’s reference' })
  @ApiZodBody(SettlePaymentSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async settlePayment(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(SettlePaymentSchema)) body: z.infer<typeof SettlePaymentSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: SERVICING_ACTIONS.settlePayment,
      principal,
      payload: { paymentId: id, ...body },
      comment,
      execute: gatedOnly,
    });
    return this.gated(outcome, (receiptNo: string) => receiptNo);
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
