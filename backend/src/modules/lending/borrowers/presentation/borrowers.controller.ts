import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Query } from '@nestjs/common';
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
import { apiSchema, isoDateTime, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { ApprovalTicketDto } from '#modules/approvals/presentation/approvals.controller.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { branchCode, ethiopianMobile, formBoolean, LendingId, reason } from '#modules/lending/kernel/presentation/lending-dto.js';
import { PHONE_CHANGE_ACTION } from '../application/borrower-approval.handlers.js';
import { BorrowersUseCases } from '../application/borrowers.use-cases.js';
import { accountInUse } from '../domain/borrower.js';
import { DocumentDto, documentDto } from './documents.controller.js';

export const BorrowerListItemDto = apiSchema(
  'LendingBorrowerListItem',
  z.object({
    id: z.string(),
    phoneNumber: z.string(),
    fullName: z.string().nullable(),
    status: z.string(),
    isNpl: z.boolean(),
    branchCode: z.string().nullable(),
    loanCount: z.int(),
    activeLoans: z.int(),
    maxDaysPastDue: z.int(),
    lastSeenAt: isoDateTime(),
  }),
);

export const BorrowerDetailDto = apiSchema(
  'LendingBorrowerDetail',
  z.object({
    id: z.string(),
    phoneNumber: z.string(),
    fullName: z.string().nullable(),
    status: z.string(),
    isNpl: z.boolean(),
    nplSince: isoDateTime().nullable(),
    /** Home branch; everything they borrow belongs to it. */
    branch: z
      .object({
        code: z.string(),
        name: z.string().nullable(),
        district: z.string().nullable(),
        /** CBS (core banking) or STAFF. */
        source: z.string().nullable(),
      })
      .nullable(),
    firstSeenAt: isoDateTime(),
    lastSeenAt: isoDateTime(),
    phones: z.array(z.string()),
    accounts: z.array(
      z.object({
        accountNumber: z.string(),
        accountName: z.string().nullable(),
        source: z.string(),
        verifiedAt: isoDateTime(),
        /** The account in use: loans are paid into it and scoring reads it (chosen, or the only one). */
        chosen: z.boolean(),
        /** When the borrower chose it in the app; null when they did not (yet). */
        chosenAt: isoDateTime().nullable(),
      }),
    ),
    applications: z.array(
      z.object({
        id: z.string(),
        applicationNo: z.string(),
        productName: z.string(),
        status: z.string(),
        requestedAmount: z.int(),
        createdAt: isoDateTime(),
      }),
    ),
    dataRows: z.array(
      z.object({
        dataSet: z.string(),
        providerName: z.string(),
        data: z.record(z.string(), z.unknown()),
        updatedAt: isoDateTime(),
      }),
    ),
    documents: z.array(DocumentDto.zod),
  }),
);

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  npl: formBoolean.optional(),
  status: z.enum(['ACTIVE', 'BLOCKED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
const StatusSchema = z.strictObject({
  status: z.enum(['ACTIVE', 'BLOCKED']),
  reason: z.string().trim().max(1000).nullish(),
});
const BranchSchema = z.strictObject({ branchCode: branchCode.nullable() });
const PhoneChangeSchema = z.strictObject({ newPhoneNumber: ethiopianMobile, reason });

function parseData(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Borrowers as staff see them; blocking and phone changes are platform-wide. */
@ApiTags('Lending — Borrowers')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/borrowers', version: '1' })
export class BorrowersController extends BaseController {
  constructor(
    private readonly borrowers: BorrowersUseCases,
    @Inject(APPROVAL_GATE) private readonly approvals: ApprovalGate,
  ) {
    super();
  }

  @Get()
  @RequirePermissions(lp('borrowers', 'read'))
  @ApiOperation({ summary: 'Borrowers (search by phone or name; NPL and status filters)' })
  @ApiEnvelope(200, 'Borrowers', BorrowerListItemDto, true)
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ListQuery)) query: z.infer<typeof ListQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof BorrowerListItemDto>>>> {
    const { rows, total } = await this.borrowers.list(
      principal,
      { search: query.q, npl: query.npl, status: query.status },
      query.page,
      query.pageSize,
    );
    return this.paginated(createPage(rows, total, query), (b) => ({
      ...b,
      lastSeenAt: b.lastSeenAt.toISOString(),
    }));
  }

  @Get(':id')
  @RequirePermissions(lp('borrowers', 'read'))
  @ApiOperation({ summary: 'One borrower: accounts, phones, applications, data, documents' })
  @ApiEnvelope(200, 'Borrower', BorrowerDetailDto)
  async get(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
  ): Promise<ApiResult<ApiDto<typeof BorrowerDetailDto>>> {
    const d = await this.borrowers.detail(principal, id);
    const inUse = accountInUse(d.accounts);
    return this.ok({
      id: d.borrower.id,
      phoneNumber: d.borrower.phoneNumber,
      fullName: d.borrower.fullName,
      status: d.borrower.status,
      isNpl: d.borrower.isNpl,
      nplSince: d.borrower.nplSince?.toISOString() ?? null,
      branch: d.borrower.branchCode
        ? {
            code: d.borrower.branchCode,
            name: d.branch?.name ?? null,
            district: d.branch?.district ?? null,
            source: d.borrower.branchSource,
          }
        : null,
      firstSeenAt: d.borrower.firstSeenAt.toISOString(),
      lastSeenAt: d.borrower.lastSeenAt.toISOString(),
      phones: d.phones,
      accounts: d.accounts.map((a) => ({
        accountNumber: a.accountNumber,
        accountName: a.accountName,
        source: a.source,
        verifiedAt: a.verifiedAt.toISOString(),
        chosen: a === inUse,
        chosenAt: a.chosenAt?.toISOString() ?? null,
      })),
      applications: d.applications.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
      dataRows: d.dataRows.map((r) => ({
        dataSet: r.dataSet,
        providerName: r.providerName,
        data: parseData(r.data),
        updatedAt: r.updatedAt.toISOString(),
      })),
      documents: d.documents.map(documentDto),
    });
  }

  @Patch(':id/status')
  @RequirePermissions(lp('borrowers', 'update'))
  @ApiOperation({ summary: 'Block or unblock (loans on the books are not affected)' })
  @ApiZodBody(StatusSchema)
  @ApiEnvelope(200, 'Updated')
  async setStatus(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(StatusSchema)) body: z.infer<typeof StatusSchema>,
  ): Promise<ApiResult<null>> {
    await this.borrowers.setStatus(principal, id, body.status, body.reason ?? null);
    return this.empty(body.status === 'BLOCKED' ? 'Borrower blocked.' : 'Borrower unblocked.');
  }

  @Put(':id/branch')
  @RequirePermissions(lp('borrowers', 'update'))
  @ApiOperation({ summary: 'Say which branch a borrower belongs to (null: the one core banking names)' })
  @ApiZodBody(BranchSchema)
  @ApiEnvelope(200, 'Updated')
  async setBranch(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(BranchSchema)) body: z.infer<typeof BranchSchema>,
  ): Promise<ApiResult<null>> {
    await this.borrowers.setBranch(principal, id, body.branchCode);
    return this.empty('Branch saved.');
  }

  @Post(':id/phone-change')
  @HttpCode(202)
  @RequirePermissions(lp('borrowers', 'update'))
  @ApiOperation({ summary: 'Request a change of phone number (always needs approval)' })
  @ApiZodBody(PhoneChangeSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async phoneChange(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(PhoneChangeSchema)) body: z.infer<typeof PhoneChangeSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: PHONE_CHANGE_ACTION,
      principal,
      payload: { borrowerId: id, newPhoneNumber: body.newPhoneNumber, reason: body.reason },
      comment,
      execute: () => Promise.reject(new Error('Phone changes always need approval.')),
    });
    return this.gated(outcome, (result: string) => result);
  }
}
