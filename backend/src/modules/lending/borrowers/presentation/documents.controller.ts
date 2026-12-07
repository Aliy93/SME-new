import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { Principal } from '#core/application/security/principal.js';
import { createPage } from '#core/domain/pagination.js';
import { BaseController } from '#core/presentation/base.controller.js';
import { ApiAuth, ApiEnvelope, ApiStandardErrors } from '#core/presentation/decorators/api-docs.decorators.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import { apiSchema, isoDateTime, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { dayToIso, today } from '#modules/lending/domain/business-date.js';
import { binaryFile, LendingFileDto, type LendingFile } from '#modules/lending/kernel/presentation/lending-file.dto.js';
import { LendingId } from '#modules/lending/kernel/presentation/lending-dto.js';
import type { QueueDocument, StoredDocument } from '../application/ports/borrower-document.repository.js';
import { BorrowerDocuments } from '../application/borrower-documents.service.js';

const DocumentCore = z.object({
  id: z.string(),
  borrowerId: z.string(),
  documentTypeId: z.string(),
  providerId: z.string().nullable(),
  version: z.int(),
  status: z.string(),
  fileName: z.string().nullable(),
  mimeType: z.string().nullable(),
  sizeBytes: z.int().nullable(),
  sha256: z.string().nullable(),
  value: z.string().nullable(),
  expiresOn: z.string().nullable(),
  submittedAt: isoDateTime(),
  reviewedByName: z.string().nullable(),
  reviewedAt: isoDateTime().nullable(),
  reviewNote: z.string().nullable(),
});

export const DocumentDto = apiSchema(
  'LendingBorrowerDocument',
  DocumentCore.extend({
    borrower: z.object({ id: z.string(), fullName: z.string().nullable(), phoneNumber: z.string() }),
    typeName: z.string(),
    providerName: z.string().nullable(),
    replacesApproved: z.boolean(),
    /** Waiting for review longer than the review-time target (Settings → Lending). */
    overdue: z.boolean(),
    /** The borrower's application waiting for these documents, if any. */
    loanWaiting: z
      .object({ applicationNo: z.string(), amount: z.int(), productName: z.string() })
      .nullable(),
  }),
);

export const DocumentDetailDto = apiSchema(
  'LendingBorrowerDocumentDetail',
  z.object({
    document: DocumentCore,
    type: z
      .object({
        name: z.string(),
        description: z.string(),
        kind: z.string(),
        requiresExpiry: z.boolean(),
        scope: z.string(),
        providerName: z.string().nullable(),
      })
      .nullable(),
    history: z.array(DocumentCore),
    duplicates: z.array(
      z.object({
        id: z.string(),
        typeName: z.string(),
        borrower: z.object({ id: z.string(), fullName: z.string().nullable(), phoneNumber: z.string() }),
      }),
    ),
    /** Same-file matches under borrowers of branches the caller does not see. */
    duplicatesElsewhere: z.int(),
    /** Why the caller cannot decide this pending document, if they cannot. */
    scopeNote: z.string().nullable(),
  }),
);

const core = (d: StoredDocument): z.infer<typeof DocumentCore> => ({
  id: d.id,
  borrowerId: d.borrowerId,
  documentTypeId: d.documentTypeId,
  providerId: d.providerId,
  version: d.version,
  // Past its expiry an approved document no longer counts, as the borrower is told:
  // staff see it the same way.
  status: d.status === 'APPROVED' && d.expiresDay !== null && d.expiresDay < today() ? 'EXPIRED' : d.status,
  fileName: d.fileName,
  mimeType: d.mimeType,
  sizeBytes: d.sizeBytes,
  sha256: d.sha256,
  value: d.value,
  expiresOn: d.expiresDay === null ? null : dayToIso(d.expiresDay),
  submittedAt: d.submittedAt.toISOString(),
  reviewedByName: d.reviewedByName,
  reviewedAt: d.reviewedAt?.toISOString() ?? null,
  reviewNote: d.reviewNote,
});

export const documentDto = (d: QueueDocument & { overdue?: boolean }): ApiDto<typeof DocumentDto> => ({
  ...core(d),
  borrower: d.borrower,
  typeName: d.typeName,
  providerName: d.providerName,
  replacesApproved: d.replacesApproved,
  overdue: d.overdue ?? false,
  loanWaiting: d.loanWaiting,
});

const QueueQuery = z.object({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED', 'WITHDRAWN', 'ALL']).default('PENDING'),
  owner: z.enum(['bank', 'providers', 'all']).default('bank'),
  /** overdue: past the review-time target; loanWaiting: an application waits for them. */
  only: z.enum(['overdue', 'loanWaiting']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const DecisionSchema = z.strictObject({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().trim().max(1000).nullish(),
  expiresOn: z.iso.date().nullish(),
});

/**
 * Borrower documents for review. The borrower is the maker and the reviewer
 * the checker: bank documents are decided by bank staff, a provider's by that
 * provider's staff.
 */
@ApiTags('Lending — Borrower documents')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/documents', version: '1' })
export class DocumentsController extends BaseController {
  constructor(private readonly documents: BorrowerDocuments) {
    super();
  }

  @Get()
  @RequirePermissions(lp('documents', 'read'))
  @ApiOperation({ summary: 'Review queue: documents grouped by borrower (a page of borrowers)' })
  @ApiEnvelope(200, 'Documents', DocumentDto, true)
  async queue(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(QueueQuery)) query: z.infer<typeof QueueQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof DocumentDto>>>> {
    const { documents, totalBorrowers } = await this.documents.queue(
      principal,
      { status: query.status, owner: query.owner, search: query.q, only: query.only },
      query.page,
      query.pageSize,
    );
    return this.paginated(createPage(documents, totalBorrowers, query), documentDto);
  }

  @Get(':id')
  @RequirePermissions(lp('documents', 'read'))
  @ApiOperation({ summary: 'One document with its versions and same-file matches' })
  @ApiEnvelope(200, 'Document', DocumentDetailDto)
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof DocumentDetailDto>>> {
    const d = await this.documents.detail(principal, id);
    return this.ok({
      document: core(d.doc),
      type: d.type
        ? {
            name: d.type.name,
            description: d.type.description,
            kind: d.type.kind,
            requiresExpiry: d.type.requiresExpiry,
            scope: d.type.scope,
            providerName: d.type.providerName,
          }
        : null,
      history: d.history.map(core),
      duplicates: d.duplicates.map(({ id, typeName, borrower }) => ({ id, typeName, borrower })),
      duplicatesElsewhere: d.duplicatesElsewhere,
      scopeNote: d.scopeNote,
    });
  }

  @Get(':id/file')
  @RequirePermissions(lp('documents', 'read'))
  @ApiOperation({ summary: 'The stored file (always downloaded, never rendered inline)' })
  @ApiEnvelope(200, 'File', LendingFileDto)
  async file(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<LendingFile>> {
    const f = await this.documents.file(principal, id);
    return this.ok(binaryFile(f.fileName.replace(/"/g, ''), f.mimeType, f.bytes));
  }

  @Post(':id/decision')
  @HttpCode(200)
  @RequirePermissions(lp('documents', 'approve'))
  @ApiOperation({
    summary:
      'Approve or reject a pending document. The borrower is told by SMS, once for documents approved together; an application waiting for them moves on.',
  })
  @ApiZodBody(DecisionSchema)
  @ApiEnvelope(200, 'Decided')
  async decide(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(DecisionSchema)) body: z.infer<typeof DecisionSchema>,
  ): Promise<ApiResult<null>> {
    await this.documents.review(principal, id, body.decision, {
      note: body.note ?? null,
      expiresOn: body.expiresOn ?? null,
    });
    return this.empty(
      body.decision === 'APPROVE' ? 'Document approved.' : 'Document rejected. The borrower has been told.',
    );
  }
}
