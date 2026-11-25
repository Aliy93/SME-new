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
import {
  ApiAuth,
  ApiEnvelope,
  ApiStandardErrors,
} from '#core/presentation/decorators/api-docs.decorators.js';
import { ApiChangeReason, ChangeReason } from '#core/presentation/decorators/change-reason.decorator.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import { apiSchema, isoDateTime, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { ApprovalTicketDto } from '#modules/approvals/presentation/approvals.controller.js';
import { ApprovalUseCases } from '#modules/approvals/application/approval.use-cases.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { COLLECTION_COMPONENTS, COLLECTION_LABELS } from '#modules/lending/domain/accounting/collections.js';
import { dayToIso } from '#modules/lending/domain/business-date.js';
import {
  amountCell,
  exportFormat,
  LendingFileDto,
  tableFile,
  type LendingFile,
} from '#modules/lending/kernel/presentation/lending-file.dto.js';
import { amountText, dayRange, isoDate, LendingId, reason, reference } from '#modules/lending/kernel/presentation/lending-dto.js';
import { AccountingUseCases } from '../application/accounting.use-cases.js';
import {
  COLLECTION_TRANSFER_ACTION,
  COLLECTION_TRANSFER_RESOURCE,
  COLLECTION_TRANSFER_REVERSAL_ACTION,
} from '../application/collection-transfer-approval.handlers.js';
import { CollectionTransfers, transferResource } from '../application/collection-transfers.use-cases.js';
import type { CollectionTransferRecord } from '../application/ports/collection-transfer.repository.js';

const component = z.enum(COLLECTION_COMPONENTS);
const status = z.enum(['POSTED', 'REVERSED']);
/** A core-banking account or GL number, or the name it goes by. */
const account = z.string().trim().min(3).max(60);

export const CollectionPositionDto = apiSchema(
  'LendingCollectionPosition',
  z.object({
    component,
    available: z.int(),
    transferred: z.int(),
    pendingApprovalId: z.string().nullable(),
    lastAccounts: z.object({ fromAccount: z.string(), toAccount: z.string() }).nullable(),
  }),
);
export const CollectionTransferDto = apiSchema(
  'LendingCollectionTransfer',
  z.object({
    id: z.string(),
    component,
    amount: z.int(),
    reference: z.string(),
    fromAccount: z.string().nullable(),
    toAccount: z.string().nullable(),
    transferredOn: z.string(),
    note: z.string().nullable(),
    status,
    journalNo: z.string(),
    requestedBy: z.string(),
    approvedBy: z.string(),
    createdAt: isoDateTime(),
    reversalJournalNo: z.string().nullable(),
    reversalReason: z.string().nullable(),
    reversedBy: z.string().nullable(),
    reversedAt: isoDateTime().nullable(),
  }),
);

const ProviderQuery = z.object({ providerId: LendingId });
const Filter = z.object({ providerId: LendingId, component: component.optional(), status: status.optional() });
const PageQuery = Filter.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
}).and(dayRange(365));
const ExportQuery = Filter.extend({ format: exportFormat }).and(dayRange(365));
const TransferSchema = z.strictObject({
  providerId: LendingId,
  component,
  amount: amountText,
  reference,
  fromAccount: account,
  toAccount: account,
  transferredOn: isoDate,
  note: z.string().trim().max(200).optional(),
});
const ReversalSchema = z.strictObject({ reason });

const toDto = (t: CollectionTransferRecord): ApiDto<typeof CollectionTransferDto> => ({
  id: t.id,
  component: t.component,
  amount: t.amount,
  reference: t.reference,
  fromAccount: t.fromAccount,
  toAccount: t.toAccount,
  transferredOn: dayToIso(t.transferDay),
  note: t.note,
  status: t.status,
  journalNo: t.journalNo,
  requestedBy: t.requestedBy,
  approvedBy: t.approvedBy,
  createdAt: t.createdAt.toISOString(),
  reversalJournalNo: t.reversalJournalNo,
  reversalReason: t.reversalReason,
  reversedBy: t.reversedBy,
  reversedAt: t.reversedAt?.toISOString() ?? null,
});

/** Transfers of collected income and tax out of a provider's loan fund. */
@ApiTags('Lending — Accounting')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/accounting/transfers', version: '1' })
export class CollectionTransfersController extends BaseController {
  constructor(
    private readonly transfers: CollectionTransfers,
    private readonly accounting: AccountingUseCases,
    private readonly approvals: ApprovalUseCases,
    @Inject(APPROVAL_GATE) private readonly gate: ApprovalGate,
  ) {
    super();
  }

  @Get('positions')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'What is collected and can be transferred, per kind (the ledger balance)' })
  @ApiEnvelope(200, 'Positions', { type: 'array', items: CollectionPositionDto.ref })
  async positions(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ProviderQuery)) query: z.infer<typeof ProviderQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof CollectionPositionDto>>>> {
    const positions = await this.transfers.positions(principal, query.providerId);
    const pending = await this.approvals.pendingOf(
      COLLECTION_TRANSFER_RESOURCE,
      positions.map((p) => transferResource(query.providerId, p.component)),
    );
    return this.ok(
      positions.map((p) => ({
        ...p,
        pendingApprovalId: pending.get(transferResource(query.providerId, p.component)) ?? null,
      })),
    );
  }

  @Get()
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'The register of transfers (paginated)' })
  @ApiEnvelope(200, 'Transfers', CollectionTransferDto, true)
  async list(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(PageQuery)) query: z.infer<typeof PageQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof CollectionTransferDto>>>> {
    const { rows, total } = await this.transfers.page(
      principal,
      query,
      (query.page - 1) * query.pageSize,
      query.pageSize,
    );
    return this.paginated(createPage(rows, total, query), toDto);
  }

  @Get('export')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'The register as CSV or Excel (audited)' })
  @ApiEnvelope(200, 'File', LendingFileDto)
  async export(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ExportQuery)) query: z.infer<typeof ExportQuery>,
  ): Promise<ApiResult<LendingFile>> {
    const { rows } = await this.transfers.page(principal, query, 0, 20_000);
    await this.accounting.recordExport(principal, 'COLLECTION_TRANSFERS_EXPORTED', {
      providerId: query.providerId,
      from: dayToIso(query.from),
      to: dayToIso(query.to),
    });
    return this.ok(
      tableFile(
        query.format,
        `collection-transfers_${dayToIso(query.from)}_${dayToIso(query.to)}`,
        ['Transferred on', 'What', 'Amount', 'Reference', 'From account', 'To account', 'Status', 'Journal', 'Requested by', 'Approved by', 'Recorded at', 'Reversed by', 'Reversed at', 'Reversal reason', 'Note'],
        rows.map((t) => [dayToIso(t.transferDay), COLLECTION_LABELS[t.component], amountCell(t.amount), t.reference, t.fromAccount ?? '', t.toAccount ?? '', t.status, t.journalNo, t.requestedBy, t.approvedBy, t.createdAt.toISOString(), t.reversedBy ?? '', t.reversedAt?.toISOString() ?? '', t.reversalReason ?? '', t.note ?? '']),
      ),
    );
  }

  @Post()
  @HttpCode(202)
  @RequirePermissions(lp('accounting', 'create'))
  @ApiOperation({ summary: 'Record a transfer made at the bank (always needs approval)' })
  @ApiZodBody(TransferSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async create(
    @CurrentPrincipal() principal: Principal,
    @Body(zod(TransferSchema)) body: z.infer<typeof TransferSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.gate.submit({
      action: COLLECTION_TRANSFER_ACTION,
      principal,
      payload: body,
      comment,
      execute: () => Promise.reject(new Error('Transfers always need approval.')),
    });
    return this.gated(outcome, (journalNo: string) => journalNo);
  }

  @Post(':id/reverse')
  @HttpCode(202)
  @RequirePermissions(lp('accounting', 'create'))
  @ApiOperation({ summary: 'Reverse a transfer recorded by mistake (always needs approval)' })
  @ApiZodBody(ReversalSchema)
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async reverse(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Body(zod(ReversalSchema)) body: z.infer<typeof ReversalSchema>,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.gate.submit({
      action: COLLECTION_TRANSFER_REVERSAL_ACTION,
      principal,
      payload: { transferId: id, reason: body.reason },
      comment: body.reason,
      execute: () => Promise.reject(new Error('Reversals always need approval.')),
    });
    return this.gated(outcome, (journalNo: string) => journalNo);
  }
}
