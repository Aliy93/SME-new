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
import { ApprovalUseCases } from '#modules/approvals/application/approval.use-cases.js';
import { ApprovalTicketDto } from '#modules/approvals/presentation/approvals.controller.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { parseDocumentSnapshot } from '#modules/lending/domain/document-requirements.js';
import { parseRequiredDocuments } from '#modules/lending/domain/document-files.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { parseUserAmount } from '#modules/lending/domain/money.js';
import { SCORING_OPERATORS } from '#modules/lending/domain/scoring.js';
import { APPLICATION_STATUSES, DISBURSEMENT_STATUSES } from '#modules/lending/domain/types.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import {
  BORROWER_FILES,
  type BorrowerFiles,
} from '#modules/lending/kernel/application/ports/borrower-files.port.js';
import { binaryFile, LendingFileDto, type LendingFile } from '#modules/lending/kernel/presentation/lending-file.dto.js';
import { LendingId, reason, reference } from '#modules/lending/kernel/presentation/lending-dto.js';
import { ApplicationsUseCases } from '../application/applications.use-cases.js';
import { Disbursements } from '../application/disbursements.service.js';
import {
  DISBURSEMENT_RESOURCE,
  RESOLVE_DISBURSEMENT_ACTION,
  REVERSE_PAYOUT_ACTION,
} from '../application/origination-approval.handlers.js';
import {
  ApplicationDetailDto,
  ApplicationListItemDto,
  ApproveResultDto,
  DisbursementCountsDto,
  DisbursementRowDto,
  eligibilityDto,
  QueueRunDto,
  ScorePreviewDto,
} from './origination.dto.js';

const ListQuery = z.object({
  // None: every application (the console's "All"); a status narrows it, the queues among them.
  status: z.enum(APPLICATION_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
  borrowerId: LendingId.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const ApproveSchema = z.strictObject({
  amount: z.union([z.string(), z.number()]).nullish(),
  note: z.string().trim().max(2000).nullish(),
});
const RejectSchema = z.strictObject({
  reason: z.string().trim().min(5, 'Give the borrower a reason.').max(2000),
});
const DisbursementQuery = z.object({
  status: z.enum(DISBURSEMENT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const ResolveSchema = z.strictObject({
  resolution: z.enum(['CONFIRM', 'FAIL']),
  reference: z.string().trim().max(60).optional(),
  note: reason,
});
const ReversePayoutSchema = z.strictObject({ reference, reason });
const PreviewSchema = z.strictObject({
  parameters: z
    .array(
      z.object({
        field: z.string().trim().max(100),
        name: z.string().trim().max(100).optional(),
        weight: z.coerce.number().int(),
        rules: z.array(
          z.object({ operator: z.enum(SCORING_OPERATORS), value: z.string().trim().max(500), score: z.coerce.number().int() }),
        ),
      }),
    )
    .max(50)
    .optional(),
  phone: z.string().trim().max(20).optional(),
  values: z.record(z.string(), z.unknown()).optional(),
});

const APPROVED_MESSAGE: Record<string, string> = {
  SUCCEEDED: 'Approved and disbursed.',
  UNCONFIRMED:
    'Approved. Core banking did not confirm the transfer, so the loan is booked until the payout is reconciled on the Disbursements page.',
  FAILED: 'Approved, but the transfer failed. The loan was closed with nothing owed.',
  // Switched off in the moment between the approval and the payout.
  QUEUED: 'Approved. Disbursements are switched off, so the loan is queued.',
};

/**
 * Applications under review, disbursements, and the credit-scoring preview.
 * The borrower is the maker of an application and the reviewer its checker.
 */
@ApiTags('Lending — Applications & disbursements')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending', version: '1' })
export class ApplicationsController extends BaseController {
  constructor(
    private readonly applications: ApplicationsUseCases,
    private readonly disbursements: Disbursements,
    private readonly settings: LendingSettings,
    @Inject(BORROWER_FILES) private readonly files: BorrowerFiles,
    @Inject(APPROVAL_GATE) private readonly approvals: ApprovalGate,
    private readonly approvalRequests: ApprovalUseCases,
  ) {
    super();
  }

  @Get('applications')
  @RequirePermissions(lp('applications', 'read'))
  @ApiOperation({ summary: 'Applications (oldest first while waiting for review)' })
  @ApiEnvelope(200, 'Applications', ApplicationListItemDto, true)
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ListQuery)) query: z.infer<typeof ListQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof ApplicationListItemDto>>>> {
    const { rows, total } = await this.applications.list(
      principal,
      { status: query.status, search: query.q, borrowerId: query.borrowerId },
      query.page,
      query.pageSize,
    );
    return this.paginated(createPage(rows, total, query), (a) => ({ ...a, createdAt: a.createdAt.toISOString() }));
  }

  @Get('applications/:id')
  @RequirePermissions(lp('applications', 'read'))
  @ApiOperation({ summary: "An application with, while open, today's eligibility and documents" })
  @ApiEnvelope(200, 'Application', ApplicationDetailDto)
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof ApplicationDetailDto>>> {
    const { application: a, context, checklist, now, lapsesAt, hold } = await this.applications.detail(principal, id);
    const legacyNames = new Map(parseRequiredDocuments(context.legacyRequiredDocuments).map((d) => [d.key, d.name]));
    return this.ok({
      id: a.id,
      applicationNo: a.applicationNo,
      status: a.status,
      providerId: a.providerId,
      productId: a.productId,
      productName: context.productName,
      providerName: context.providerName,
      requestedAmount: a.requestedAmount,
      approvedAmount: a.approvedAmount,
      score: a.score,
      eligibleAmount: a.eligibleAmount,
      disbursementAccount: a.disbursementAccount,
      reviewNote: a.reviewNote,
      reviewedByName: a.reviewedByName,
      reviewedAt: a.reviewedAt?.toISOString() ?? null,
      loanId: a.loanId,
      createdAt: a.createdAt.toISOString(),
      lapsesAt: lapsesAt?.toISOString() ?? null,
      requiresReview: context.requiresReview,
      borrower: context.borrower,
      documentSnapshot: parseDocumentSnapshot(a.documentSnapshot).map((e) => ({
        documentId: e.documentId,
        documentTypeId: e.documentTypeId,
        name: e.name,
        scope: e.scope,
        version: e.version,
        fileName: e.fileName ?? null,
        value: e.value ?? null,
        expiresOn: e.expiresOn ?? null,
        approvedBy: e.approvedBy ?? null,
        approvedAt: e.approvedAt ?? null,
      })),
      checklist: checklist.map((item) => ({
        typeId: item.type.id,
        name: item.type.name,
        scope: item.type.scope,
        providerName: item.type.providerName,
        kind: item.type.kind,
        status: item.status,
        satisfied: item.satisfied,
        approved: item.approved
          ? {
              id: item.approved.id,
              version: item.approved.version,
              fileName: item.approved.fileName,
              value: item.approved.value,
              expiresOn: item.approved.expiresOn,
              reviewedByName: item.approved.reviewedByName,
              reviewedAt: item.approved.reviewedAt,
            }
          : null,
        pendingId: item.pending?.id ?? null,
      })),
      now: now ? eligibilityDto(now) : null,
      hold,
      legacyDocuments: context.legacyDocuments.map((d) => ({
        id: d.id,
        name: legacyNames.get(d.documentKey) ?? d.documentKey,
        fileName: d.fileName,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        uploadedAt: d.uploadedAt.toISOString(),
      })),
      answers: context.answers.map((x) => ({ name: legacyNames.get(x.documentKey) ?? x.documentKey, value: x.value })),
    });
  }

  @Get('applications/documents/:documentId/file')
  @RequirePermissions(lp('applications', 'read'))
  @ApiOperation({ summary: 'A file uploaded with an application before documents were reviewed ahead' })
  @ApiEnvelope(200, 'File', LendingFileDto)
  async legacyFile(
    @CurrentPrincipal() principal: Principal,
    @Param('documentId', zod(LendingId)) documentId: string,
  ): Promise<ApiResult<LendingFile>> {
    const doc = await this.applications.legacyDocument(principal, documentId);
    const bytes = await this.files.read(doc.storageName);
    if (!bytes) throw new ApiError(404, 'Document not found.');
    return this.ok(binaryFile(doc.fileName.replace(/"/g, ''), doc.mimeType, bytes));
  }

  @Post('applications/:id/approve')
  @HttpCode(200)
  @RequirePermissions(lp('applications', 'approve'))
  @ApiOperation({ summary: 'Approve (re-evaluated as of now; may lower the amount) and disburse' })
  @ApiZodBody(ApproveSchema)
  @ApiEnvelope(200, 'Approved', ApproveResultDto)
  async approve(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ApproveSchema)) body: z.infer<typeof ApproveSchema>,
  ): Promise<ApiResult<ApiDto<typeof ApproveResultDto>>> {
    let amount: number | null = null;
    if (body.amount !== undefined && body.amount !== null && String(body.amount).trim() !== '') {
      amount = parseUserAmount(body.amount);
      if (amount === null) throw new ApiError(400, 'Enter a valid amount.', 'amount');
    }
    const result = await this.applications.approve(principal, id, { amount, note: body.note ?? null });
    return this.ok(
      result,
      APPROVED_MESSAGE[result.disbursement] ?? 'Approved. The disbursement outcome is unknown and needs checking.',
    );
  }

  @Post('applications/:id/reject')
  @HttpCode(200)
  @RequirePermissions(lp('applications', 'approve'))
  @ApiOperation({ summary: 'Reject (the borrower is told by SMS)' })
  @ApiZodBody(RejectSchema)
  @ApiEnvelope(200, 'Rejected')
  async reject(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(RejectSchema)) body: z.infer<typeof RejectSchema>,
  ): Promise<ApiResult<null>> {
    await this.applications.reject(principal, id, body.reason);
    return this.empty('Application rejected.');
  }

  // ── Disbursements ─────────────────────────────────────────────────────────

  @Get('disbursements')
  @RequirePermissions(lp('disbursements', 'read'))
  @ApiOperation({ summary: 'Disbursement attempts' })
  @ApiEnvelope(200, 'Attempts', DisbursementRowDto, true)
  async disbursementList(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(DisbursementQuery)) query: z.infer<typeof DisbursementQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof DisbursementRowDto>>>> {
    const { rows, total } = await this.disbursements.list(principal, query.status, query.page, query.pageSize);
    // A decision already waiting for a checker: the row says so instead of offering a second one.
    const pending = await this.approvalRequests.pendingOf(
      DISBURSEMENT_RESOURCE,
      rows.filter((r) => ['UNKNOWN', 'SENT', 'UNCONFIRMED'].includes(r.status)).map((r) => r.id),
    );
    return this.paginated(createPage(rows, total, query), (r) => ({
      id: r.id,
      attemptNo: r.attemptNo,
      status: r.status,
      amount: r.amount,
      creditAccount: r.creditAccount,
      cbsReference: r.cbsReference,
      httpStatus: r.httpStatus,
      errorMessage: r.errorMessage,
      createdAt: r.createdAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
      pendingApprovalId: pending.get(r.id) ?? null,
      loan: {
        id: r.loan.id,
        loanNumber: r.loan.loanNumber,
        status: r.loan.status,
        borrower: r.loan.borrower,
        providerName: r.loan.provider.name,
        fundingAccountNo: r.loan.provider.fundingAccountNo,
      },
    }));
  }

  @Get('disbursements/counts')
  @RequirePermissions(lp('disbursements', 'read'))
  @ApiOperation({ summary: 'Attempts by status, and whether sending is switched on' })
  @ApiEnvelope(200, 'Counts', DisbursementCountsDto)
  async disbursementCounts(
    @CurrentPrincipal() principal: Principal,
  ): Promise<ApiResult<ApiDto<typeof DisbursementCountsDto>>> {
    const { counts } = await this.disbursements.list(principal, undefined, 1, 1);
    return this.ok({ counts, disbursementsEnabled: await this.settings.disbursementsEnabled() });
  }

  @Post('disbursements/process-queue')
  @HttpCode(200)
  @RequirePermissions(lp('disbursements', 'update'))
  @ApiOperation({ summary: 'Send queued disbursements now (platform staff)' })
  @ApiEnvelope(200, 'Run', QueueRunDto)
  async processQueue(@CurrentPrincipal() principal: Principal): Promise<ApiResult<ApiDto<typeof QueueRunDto>>> {
    const result = await this.disbursements.runQueueAs(principal);
    return this.ok(
      result,
      result.paused
        ? 'Disbursements are switched off in settings; nothing was sent.'
        : `Processed ${result.attempted} queued disbursement(s).`,
    );
  }

  @Post('disbursements/:id/resolve')
  @HttpCode(202)
  @RequirePermissions(lp('disbursements', 'update'))
  @ApiOperation({ summary: 'Request the outcome of a disbursement left in doubt' })
  @ApiZodBody(ResolveSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async resolve(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ResolveSchema)) body: z.infer<typeof ResolveSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    // A payout the loan was booked on is reconciled: what approving does depends on it.
    const booked = (await this.disbursements.find(id))?.status === 'UNCONFIRMED';
    const outcome = await this.approvals.submit({
      action: RESOLVE_DISBURSEMENT_ACTION,
      principal,
      // Only money that arrived has a reference to prove it; a reversal carries none.
      payload: {
        attemptId: id,
        resolution: body.resolution,
        ...(body.resolution === 'CONFIRM' && body.reference ? { reference: body.reference } : {}),
        note: body.note,
        booked,
      },
      comment,
      execute: () => Promise.reject(new Error('Resolutions always need approval.')),
    });
    return this.gated(outcome, (result: string) => result);
  }

  @Post('loans/:id/reverse-payout')
  @HttpCode(202)
  @RequirePermissions(lp('disbursements', 'update'))
  @ApiOperation({ summary: 'Request the reversal of a payout the bank confirmed and later returned' })
  @ApiZodBody(ReversePayoutSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async reversePayout(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ReversePayoutSchema)) body: z.infer<typeof ReversePayoutSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: REVERSE_PAYOUT_ACTION,
      principal,
      payload: { loanId: id, ...body },
      comment,
      execute: () => Promise.reject(new Error('Reversals always need approval.')),
    });
    return this.gated(outcome, (result: string) => result);
  }

  // ── Credit scoring preview ────────────────────────────────────────────────

  @Post('credit-scoring/:providerId/preview')
  @HttpCode(200)
  @RequirePermissions(lp('credit-scoring', 'read'))
  @ApiOperation({ summary: 'Score a borrower (by phone) or typed values with the stored or a draft model' })
  @ApiZodBody(PreviewSchema)
  @ApiEnvelope(200, 'Preview', ScorePreviewDto)
  async preview(
    @CurrentPrincipal() principal: Principal,
    @Param('providerId', zod(LendingId)) providerId: string,
    @Body(zod(PreviewSchema)) body: z.infer<typeof PreviewSchema>,
  ): Promise<ApiResult<ApiDto<typeof ScorePreviewDto>>> {
    return this.ok(await this.applications.scorePreview(principal, providerId, body));
  }
}
