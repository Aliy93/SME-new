import { Controller, Get, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import type { Principal } from '#core/application/security/principal.js';
import { createPage } from '#core/domain/pagination.js';
import { BaseController } from '#core/presentation/base.controller.js';
import { ApiEnvelope, ApiStandardErrors } from '#core/presentation/decorators/api-docs.decorators.js';
import { CurrentPrincipal } from '#core/presentation/decorators/current-principal.decorator.js';
import type { ApiResult } from '#core/presentation/http/api-response.js';
import type { ApiDto } from '#core/presentation/openapi/api-schema.js';
import { zod } from '#core/presentation/pipes/zod-validation.pipe.js';
import { RequirePermissions } from '#modules/authorization/presentation/authorization.decorators.js';
import { lp } from '#modules/lending/domain/access/lending-permissions.js';
import { dayToIso } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import {
  type LendingFile,
  LendingFileDto,
  tableFile,
  workbookFile,
} from '#modules/lending/kernel/presentation/lending-file.dto.js';
import { ReportsUseCases } from '../application/reports.use-cases.js';
import { NO_FILTERS, reportSheet, type ReportSheet } from './report-sheets.js';
import {
  AgingDto,
  AgingQuery,
  BorrowerAgingQuery,
  BorrowerAgingRowDto,
  CollectionsDto,
  DashboardDto,
  DisbursementReportDto,
  DisbursementReportQuery,
  EVERY_BRANCH_REPORTS,
  ExportQuery,
  FundUtilizationRowDto,
  IncomeRowDto,
  LoanReportDto,
  LoanReportQuery,
  OptionsQuery,
  OverviewDto,
  PortfolioRowDto,
  ProductPerformanceRowDto,
  ProviderRangeQuery,
  RangeQuery,
  RegulatoryDto,
  RegulatoryQuery,
  RepaymentReportDto,
  RepaymentReportQuery,
  ReportOptionsDto,
  type ReportKey,
  ScopeQuery,
  SummaryDto,
  WorkbookQuery,
} from './reports.dto.js';

const iso = (d: Date | null) => d?.toISOString() ?? null;
const isoDay = (d: number | null) => (d === null ? null : dayToIso(d));
const list = <T>(dto: { ref: T }) => ({ type: 'array', items: dto.ref });
const paging = (q: { page: number; pageSize: number }) => ({ skip: (q.page - 1) * q.pageSize, take: q.pageSize });

/**
 * Management, regulatory and accounting reports (JSON for the console's tabs,
 * CSV or Excel for export, several at once as one workbook) and the console
 * dashboard. Provider staff always get their own provider and branch staff
 * their branches, whatever the query says; a branch or district chosen on the
 * screen only narrows that.
 */
@ApiTags('Lending — Reports')
@ApiStandardErrors()
@Controller({ path: 'lending', version: '1' })
export class ReportsController extends BaseController {
  constructor(private readonly reports: ReportsUseCases) {
    super();
  }

  @Get('dashboard')
  @RequirePermissions(lp('dashboard', 'read'))
  @ApiOperation({ summary: 'The console home: the book, money moved, attention items, products, loan status' })
  @ApiEnvelope(200, 'Dashboard', DashboardDto)
  async dashboard(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ScopeQuery)) query: z.infer<typeof ScopeQuery>,
  ): Promise<ApiResult<ApiDto<typeof DashboardDto>>> {
    return this.ok(await this.reports.dashboard(principal, query.providerId ?? null));
  }

  @Get('reports/options')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'What the report screen offers: providers, branches and districts, and the business date' })
  @ApiEnvelope(200, 'Options', ReportOptionsDto)
  async options(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(OptionsQuery)) query: z.infer<typeof OptionsQuery>,
  ): Promise<ApiResult<ApiDto<typeof ReportOptionsDto>>> {
    return this.ok(await this.reports.options(principal, query.locale));
  }

  @Get('reports/summary')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Lent and received in the period; outstanding, overdue and NPL today' })
  @ApiEnvelope(200, 'Summary', SummaryDto)
  async summary(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RangeQuery)) query: z.infer<typeof RangeQuery>,
  ): Promise<ApiResult<ApiDto<typeof SummaryDto>>> {
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    return this.ok(await this.reports.summary(scope, this.reports.range(query.from, query.to)));
  }

  @Get('reports/overview')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Money lent and received in the period, with a trend; the book today' })
  @ApiEnvelope(200, 'Overview', OverviewDto)
  async overview(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RangeQuery)) query: z.infer<typeof RangeQuery>,
  ): Promise<ApiResult<ApiDto<typeof OverviewDto>>> {
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    return this.ok(await this.reports.overview(scope, this.reports.range(query.from, query.to)));
  }

  @Get('reports/loans')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Loans paid out in the period, with what each still owes and where it stands' })
  @ApiEnvelope(200, 'Loans', LoanReportDto)
  async loans(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(LoanReportQuery)) query: z.infer<typeof LoanReportQuery>,
  ): Promise<ApiResult<ApiDto<typeof LoanReportDto>>> {
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    const r = this.reports.range(query.from, query.to);
    const report = await this.reports.loans(
      scope,
      { from: r.from, to: r.to, q: query.q, standing: query.standing },
      query.sort,
      paging(query),
    );
    return this.ok({ ...report, page: query.page, pageSize: query.pageSize });
  }

  @Get('reports/disbursements')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: "Each loan's payout in the period: what was asked, what core banking credited" })
  @ApiEnvelope(200, 'Disbursements', DisbursementReportDto)
  async disbursements(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(DisbursementReportQuery)) query: z.infer<typeof DisbursementReportQuery>,
  ): Promise<ApiResult<ApiDto<typeof DisbursementReportDto>>> {
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    const r = this.reports.range(query.from, query.to);
    const report = await this.reports.disbursements(
      scope,
      { from: r.from, to: r.to, q: query.q, outcome: query.outcome },
      query.sort,
      paging(query),
    );
    return this.ok({
      ...report,
      rows: report.rows.map(({ disbursementDay, maturityDay, ...x }) => ({
        ...x,
        requestedAt: iso(x.requestedAt),
        completedAt: iso(x.completedAt),
        returnedAt: iso(x.returnedAt),
        disbursementDate: isoDay(disbursementDay),
        maturityDate: isoDay(maturityDay),
      })),
      page: query.page,
      pageSize: query.pageSize,
    });
  }

  @Get('reports/repayments')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Receipts with a value date in the period, split as they were applied' })
  @ApiEnvelope(200, 'Repayments', RepaymentReportDto)
  async repayments(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RepaymentReportQuery)) query: z.infer<typeof RepaymentReportQuery>,
  ): Promise<ApiResult<ApiDto<typeof RepaymentReportDto>>> {
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    const r = this.reports.range(query.from, query.to);
    const report = await this.reports.repayments(
      scope,
      { from: r.from, to: r.to, q: query.q, channel: query.channel, status: query.status },
      query.sort,
      paging(query),
    );
    return this.ok({
      ...report,
      rows: report.rows.map(({ valueDay, maturityDay, ...x }) => ({
        ...x,
        valueDate: dayToIso(valueDay),
        maturityDate: isoDay(maturityDay),
        receivedAt: x.receivedAt.toISOString(),
        reversedAt: iso(x.reversedAt),
      })),
      page: query.page,
      pageSize: query.pageSize,
    });
  }

  @Get('reports/portfolio')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'The active book per provider, with PAR and fund position' })
  @ApiEnvelope(200, 'Portfolio', list(PortfolioRowDto))
  async portfolio(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ScopeQuery)) query: z.infer<typeof ScopeQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof PortfolioRowDto>>>> {
    return this.ok(await this.reports.portfolio(await this.reports.scope(principal, query.providerId, query.unit)));
  }

  @Get('reports/aging')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'NBE asset classification and days-past-due buckets' })
  @ApiEnvelope(200, 'Aging', AgingDto)
  async aging(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(AgingQuery)) query: z.infer<typeof AgingQuery>,
  ): Promise<ApiResult<ApiDto<typeof AgingDto>>> {
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    const { borrowers: _, ...report } = await this.reports.aging(scope, { classification: query.class, q: query.q });
    return this.ok(report);
  }

  @Get('reports/borrower-aging')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Borrowers by their worst arrears (past due only, unless a class is chosen)' })
  @ApiEnvelope(200, 'Borrowers', BorrowerAgingRowDto, true)
  async borrowerAging(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(BorrowerAgingQuery)) query: z.infer<typeof BorrowerAgingQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof BorrowerAgingRowDto>>>> {
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    const rows = await this.reports.borrowerAging(scope, { classification: query.class, q: query.q });
    const start = (query.page - 1) * query.pageSize;
    return this.paginated(createPage(rows.slice(start, start + query.pageSize), rows.length, query));
  }

  @Get('reports/collections')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Posted receipts per provider and value date, with the principal still owed each day' })
  @ApiEnvelope(200, 'Collections', CollectionsDto)
  async collections(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RangeQuery)) query: z.infer<typeof RangeQuery>,
  ): Promise<ApiResult<ApiDto<typeof CollectionsDto>>> {
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    return this.ok(await this.reports.collections(scope, this.reports.range(query.from, query.to)));
  }

  @Get('reports/income')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Income earned (ledger) against collected (receipts), per provider' })
  @ApiEnvelope(200, 'Income', list(IncomeRowDto))
  async income(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ProviderRangeQuery)) query: z.infer<typeof ProviderRangeQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof IncomeRowDto>>>> {
    this.reports.assertEveryBranch(principal);
    const scope = await this.reports.scope(principal, query.providerId);
    return this.ok(await this.reports.income(scope, this.reports.range(query.from, query.to)));
  }

  @Get('reports/fund-utilization')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: "How much of each provider's fund is at work" })
  @ApiEnvelope(200, 'Fund utilization', list(FundUtilizationRowDto))
  async fundUtilization(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ProviderRangeQuery)) query: z.infer<typeof ProviderRangeQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof FundUtilizationRowDto>>>> {
    this.reports.assertEveryBranch(principal);
    const scope = await this.reports.scope(principal, query.providerId);
    return this.ok(await this.reports.fundUtilization(scope, this.reports.range(query.from, query.to)));
  }

  @Get('reports/regulatory')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: "The National Bank's loan register for loans disbursed in the period" })
  @ApiEnvelope(200, 'Register', RegulatoryDto)
  async regulatory(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RegulatoryQuery)) query: z.infer<typeof RegulatoryQuery>,
  ): Promise<ApiResult<ApiDto<typeof RegulatoryDto>>> {
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    const report = await this.reports.regulatory(scope, this.reports.range(query.from, query.to), {
      q: query.q,
      ...paging(query),
    });
    return this.ok({ ...report, page: query.page, pageSize: query.pageSize });
  }

  @Get('reports/products')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: "How each product's loans are doing" })
  @ApiEnvelope(200, 'Products', list(ProductPerformanceRowDto))
  async products(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ScopeQuery)) query: z.infer<typeof ScopeQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof ProductPerformanceRowDto>>>> {
    return this.ok(
      await this.reports.productPerformance(await this.reports.scope(principal, query.providerId, query.unit)),
    );
  }

  @Get('reports/export')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'A report as CSV or Excel, with the filters on screen (audited)' })
  @ApiEnvelope(200, 'File', LendingFileDto)
  async export(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ExportQuery)) query: z.infer<typeof ExportQuery>,
  ): Promise<ApiResult<LendingFile>> {
    this.assertBranchesFit(principal, [query.report], query.unit);
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    const range = this.reports.range(query.from, query.to);
    const filters = {
      q: query.q,
      classification: query.class,
      standing: query.standing,
      outcome: query.outcome,
      channel: query.channel,
      status: query.status,
      sort: query.sort ?? null,
    };
    const sheet = await reportSheet(query.report, { reports: this.reports, scope, range, filters });
    await this.reports.recordExport(principal, {
      report: query.report,
      scope,
      from: range.from,
      to: range.to,
      q: query.q,
      filters: {
        format: query.format,
        classification: query.class,
        standing: query.standing,
        outcome: query.outcome,
        channel: query.channel,
        status: query.status,
        sort: query.sort,
      },
    });
    return this.ok(tableFile(query.format, sheet.fileName, sheet.header, sheet.rows));
  }

  @Get('reports/workbook')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Several reports as one Excel workbook, a sheet each (audited)' })
  @ApiEnvelope(200, 'File', LendingFileDto)
  async workbook(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(WorkbookQuery)) query: z.infer<typeof WorkbookQuery>,
  ): Promise<ApiResult<LendingFile>> {
    this.assertBranchesFit(principal, query.reports, query.unit);
    const scope = await this.reports.scope(principal, query.providerId, query.unit);
    const range = this.reports.range(query.from, query.to);
    const sheets: ReportSheet[] = [];
    // One after another: a workbook should not take every database connection at once.
    for (const report of query.reports) {
      sheets.push(
        await reportSheet(report, { reports: this.reports, scope, range, filters: { ...NO_FILTERS, q: query.q } }),
      );
    }
    await this.reports.recordExport(principal, {
      report: 'workbook',
      sheets: query.reports,
      scope,
      from: range.from,
      to: range.to,
      q: query.q,
    });
    return this.ok(workbookFile(`reports_${dayToIso(range.from)}_${dayToIso(range.to)}`, sheets));
  }

  /** The reports drawn from a provider's accounts cover every branch: refused to branch staff, and not narrowed to one. */
  private assertBranchesFit(principal: Principal, reports: readonly ReportKey[], unit: unknown): void {
    if (!reports.some((r) => EVERY_BRANCH_REPORTS.includes(r))) return;
    this.reports.assertEveryBranch(principal);
    if (unit) throw new ApiError(400, 'Income and fund utilization cover every branch: clear the branch to export them.', 'unit');
  }
}

