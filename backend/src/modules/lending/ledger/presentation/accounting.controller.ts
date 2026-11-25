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
import {
  ApiChangeReason,
  ChangeReason,
} from '#core/presentation/decorators/change-reason.decorator.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import { apiSchema, isoDateTime, type ApiDto } from '#core/presentation/openapi/api-schema.js';
import { ApiZodBody, zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { ApprovalTicketDto } from '#modules/approvals/presentation/approvals.controller.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { dayToIso, today } from '#modules/lending/domain/business-date.js';
import { JOURNAL_TYPES } from '#modules/lending/domain/types.js';
import {
  amountCell,
  exportFormat,
  LendingFileDto,
  tableFile,
  type LendingFile,
} from '#modules/lending/kernel/presentation/lending-file.dto.js';
import {
  amountText,
  dayRange,
  isoDay,
  LendingId,
  reference,
} from '#modules/lending/kernel/presentation/lending-dto.js';
import {
  CAPITAL_ACTION,
  TAX_REMITTANCE_ACTION,
} from '../application/accounting-approval.handlers.js';
import { AccountingUseCases } from '../application/accounting.use-cases.js';

// ── Contract (money in minor units) ─────────────────────────────────────────

const FundsDto = z.object({ cash: z.int(), reserved: z.int(), available: z.int() });

export const AccountingOverviewDto = apiSchema(
  'LendingAccountingOverview',
  z.object({ funds: FundsDto, taxPayable: z.int() }),
);

export const LedgerProviderDto = apiSchema(
  'LendingLedgerProvider',
  z.object({ id: z.string(), name: z.string(), code: z.string() }),
);

export const LedgerAccountDto = apiSchema(
  'LendingLedgerAccount',
  z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    type: z.string(),
    systemKey: z.string(),
    balance: z.int(),
    isActive: z.boolean(),
  }),
);

export const JournalDto = apiSchema(
  'LendingJournal',
  z.object({
    id: z.string(),
    journalNo: z.string(),
    businessDate: z.string(),
    type: z.string(),
    description: z.string(),
    total: z.int(),
    createdAt: isoDateTime(),
    loan: z.object({ id: z.string(), loanNumber: z.string() }).nullable(),
    reversalOfId: z.string().nullable(),
    lines: z.array(
      z.object({
        code: z.string(),
        name: z.string(),
        debit: z.int(),
        credit: z.int(),
        memo: z.string().nullable(),
      }),
    ),
  }),
);

export const TrialBalanceRowDto = apiSchema(
  'LendingTrialBalanceRow',
  z.object({
    accountId: z.string(),
    code: z.string(),
    name: z.string(),
    type: z.string(),
    debit: z.int(),
    credit: z.int(),
  }),
);

export const LedgerCheckDto = apiSchema(
  'LendingLedgerCheck',
  z.object({
    providerId: z.string(),
    providerName: z.string(),
    check: z.string(),
    expected: z.int(),
    actual: z.int(),
    ok: z.boolean(),
  }),
);

export const GeneralLedgerDto = apiSchema(
  'LendingGeneralLedger',
  z.object({
    account: z.object({
      id: z.string(),
      code: z.string(),
      name: z.string(),
      type: z.string(),
      provider: z.string(),
    }),
    openingBalance: z.int(),
    closingBalance: z.int(),
    rows: z.array(
      z.object({
        date: z.string(),
        journalNo: z.string(),
        type: z.string(),
        description: z.string(),
        debit: z.int(),
        credit: z.int(),
        balance: z.int(),
      }),
    ),
  }),
);

// ── Requests ─────────────────────────────────────────────────────────────────

const ProviderQuery = z.object({ providerId: LendingId });
const AsOfQuery = z.object({ providerId: LendingId, asOf: isoDay.optional() });
const AsOfExportQuery = AsOfQuery.extend({ format: exportFormat });
const JournalsQuery = z
  .object({
    providerId: LendingId,
    type: z.enum(JOURNAL_TYPES).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(30),
  })
  .and(dayRange());
const RangeQuery = dayRange();
const RangeExportQuery = z.object({ format: exportFormat }).and(dayRange());

const CapitalSchema = z.strictObject({
  providerId: LendingId,
  direction: z.enum(['INJECT', 'WITHDRAW']),
  amount: amountText,
  reference,
  note: z.string().trim().max(200).optional(),
});
const TaxRemittanceSchema = z.strictObject({
  providerId: LendingId,
  amount: amountText,
  reference,
});

/**
 * The provider books (`/lending/accounting`). Staff confined to a provider
 * only ever see that provider's books.
 */
@ApiTags('Lending — Accounting')
@ApiAuth()
@ApiStandardErrors()
@Controller({ path: 'lending/accounting', version: '1' })
export class AccountingController extends BaseController {
  constructor(
    private readonly accounting: AccountingUseCases,
    @Inject(APPROVAL_GATE) private readonly approvals: ApprovalGate,
  ) {
    super();
  }

  @Get('providers')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'Providers whose books the caller may see' })
  @ApiEnvelope(200, 'Providers', { type: 'array', items: LedgerProviderDto.ref })
  async providers(
    @CurrentPrincipal() principal: Principal,
  ): Promise<ApiResult<Array<ApiDto<typeof LedgerProviderDto>>>> {
    return this.ok(await this.accounting.providers(principal));
  }

  @Get('overview')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'Fund position and tax payable of a provider' })
  @ApiEnvelope(200, 'Overview', AccountingOverviewDto)
  async overview(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ProviderQuery)) query: z.infer<typeof ProviderQuery>,
  ): Promise<ApiResult<ApiDto<typeof AccountingOverviewDto>>> {
    return this.ok(await this.accounting.overview(principal, query.providerId));
  }

  @Get('accounts')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'Chart of accounts with balances' })
  @ApiEnvelope(200, 'Accounts', { type: 'array', items: LedgerAccountDto.ref })
  async accounts(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ProviderQuery)) query: z.infer<typeof ProviderQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof LedgerAccountDto>>>> {
    return this.ok(await this.accounting.accounts(principal, query.providerId));
  }

  @Get('journals')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'Journals in a date range (paginated)' })
  @ApiEnvelope(200, 'Journals', JournalDto, true)
  async journals(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(JournalsQuery)) query: z.infer<typeof JournalsQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof JournalDto>>>> {
    const { rows, total } = await this.accounting.journals(principal, query);
    return this.paginated(
      createPage(rows, total, query),
      (j) => ({ ...j, businessDate: dayToIso(j.businessDay), createdAt: j.createdAt.toISOString() }),
    );
  }

  @Get('trial-balance')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'Trial balance as of a day' })
  @ApiEnvelope(200, 'Trial balance', { type: 'array', items: TrialBalanceRowDto.ref })
  async trialBalance(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(AsOfQuery)) query: z.infer<typeof AsOfQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof TrialBalanceRowDto>>>> {
    return this.ok(
      await this.accounting.trialBalance(principal, query.providerId, query.asOf ?? today()),
    );
  }

  @Get('verification')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'Ledger self-verification (balances, sub-ledger)' })
  @ApiEnvelope(200, 'Checks', { type: 'array', items: LedgerCheckDto.ref })
  async verification(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ProviderQuery)) query: z.infer<typeof ProviderQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof LedgerCheckDto>>>> {
    return this.ok(await this.accounting.verify(principal, query.providerId));
  }

  @Get('accounts/:id/ledger')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'General ledger of one account' })
  @ApiEnvelope(200, 'General ledger', GeneralLedgerDto)
  async generalLedger(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Query(zod(RangeQuery)) range: z.infer<typeof RangeQuery>,
  ): Promise<ApiResult<ApiDto<typeof GeneralLedgerDto>>> {
    return this.ok(await this.accounting.generalLedger(principal, id, range.from, range.to));
  }

  @Get('trial-balance/export')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'Trial balance as CSV or Excel' })
  @ApiEnvelope(200, 'File', LendingFileDto)
  async exportTrialBalance(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(AsOfExportQuery)) query: z.infer<typeof AsOfExportQuery>,
  ): Promise<ApiResult<LendingFile>> {
    const asOf = query.asOf ?? today();
    const providers = await this.accounting.providers(principal);
    const provider = providers.find((p) => p.id === query.providerId);
    const rows = await this.accounting.trialBalance(principal, query.providerId, asOf);
    const totals = rows.reduce(
      (t, r) => ({ debit: t.debit + r.debit, credit: t.credit + r.credit }),
      { debit: 0, credit: 0 },
    );
    await this.accounting.recordExport(principal, 'TRIAL_BALANCE_EXPORTED', {
      providerId: query.providerId,
      asOf: dayToIso(asOf),
    });
    return this.ok(
      tableFile(
        query.format,
        `trial-balance_${provider?.code ?? 'provider'}_${dayToIso(asOf)}`,
        ['Code', 'Account', 'Type', 'Debit', 'Credit'],
        [
          ...rows.map((r) => [r.code, r.name, r.type, amountCell(r.debit), amountCell(r.credit)]),
          ['', 'Total', '', amountCell(totals.debit), amountCell(totals.credit)],
        ],
      ),
    );
  }

  @Get('accounts/:id/ledger/export')
  @RequirePermissions(lp('accounting', 'read'))
  @ApiOperation({ summary: 'General ledger of one account as CSV or Excel' })
  @ApiEnvelope(200, 'File', LendingFileDto)
  async exportGeneralLedger(
    @CurrentPrincipal() principal: Principal,
    @Param('id', zod(LendingId)) id: string,
    @Query(zod(RangeExportQuery)) range: z.infer<typeof RangeExportQuery>,
  ): Promise<ApiResult<LendingFile>> {
    const ledger = await this.accounting.generalLedger(principal, id, range.from, range.to);
    await this.accounting.recordExport(principal, 'GENERAL_LEDGER_EXPORTED', {
      accountId: id,
      from: dayToIso(range.from),
      to: dayToIso(range.to),
    });
    return this.ok(
      tableFile(
        range.format,
        `ledger_${ledger.account.code}_${dayToIso(range.from)}_${dayToIso(range.to)}`,
        ['Date', 'Journal', 'Type', 'Description', 'Debit', 'Credit', 'Balance'],
        [
          ['', '', '', 'Opening balance', '', '', amountCell(ledger.openingBalance)],
          ...ledger.rows.map((r) => [
            r.date,
            r.journalNo,
            r.type,
            r.description,
            amountCell(r.debit),
            amountCell(r.credit),
            amountCell(r.balance),
          ]),
          ['', '', '', 'Closing balance', '', '', amountCell(ledger.closingBalance)],
        ],
      ),
    );
  }

  @Post('capital')
  @HttpCode(202)
  @RequirePermissions(lp('accounting', 'create'))
  @ApiOperation({ summary: 'Request a capital injection or withdrawal (always needs approval)' })
  @ApiZodBody(CapitalSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async capital(
    @CurrentPrincipal() principal: Principal,
    @Body(zod(CapitalSchema)) body: z.infer<typeof CapitalSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: CAPITAL_ACTION,
      principal,
      payload: body,
      comment,
      execute: () => Promise.reject(new Error('Capital movements always need approval.')),
    });
    return this.gated(outcome, (journalNo: string) => journalNo);
  }

  @Post('tax-remittances')
  @HttpCode(202)
  @RequirePermissions(lp('accounting', 'create'))
  @ApiOperation({ summary: 'Request a tax remittance (always needs approval)' })
  @ApiZodBody(TaxRemittanceSchema)
  @ApiChangeReason()
  @ApiEnvelope(202, 'Submitted for approval', ApprovalTicketDto)
  async taxRemittance(
    @CurrentPrincipal() principal: Principal,
    @Body(zod(TaxRemittanceSchema)) body: z.infer<typeof TaxRemittanceSchema>,
    @ChangeReason() comment: string | null,
  ): Promise<ApiResult<string | ApprovalTicket>> {
    const outcome = await this.approvals.submit({
      action: TAX_REMITTANCE_ACTION,
      principal,
      payload: body,
      comment,
      execute: () => Promise.reject(new Error('Tax remittances always need approval.')),
    });
    return this.gated(outcome, (journalNo: string) => journalNo);
  }
}
