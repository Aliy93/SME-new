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
import { dayToIso, today } from '#modules/lending/domain/business-date.js';
import { NBE_CLASSES, nbeLabel } from '#modules/lending/domain/report-helpers.js';
import {
  amountCell,
  type LendingFile,
  LendingFileDto,
  tableFile,
} from '#modules/lending/kernel/presentation/lending-file.dto.js';
import { ReportsUseCases } from '../application/reports.use-cases.js';
import {
  AgingDto,
  AgingQuery,
  BorrowerAgingQuery,
  BorrowerAgingRowDto,
  CollectionsDto,
  DashboardDto,
  DisbursementReportRowDto,
  ExportQuery,
  FundUtilizationRowDto,
  IncomeRowDto,
  OverviewDto,
  PortfolioRowDto,
  ProductPerformanceRowDto,
  RangeQuery,
  RegulatoryDto,
  RegulatoryQuery,
  ReportProviderDto,
  ScopeQuery,
} from './reports.dto.js';

const iso = (d: Date | null) => d?.toISOString() ?? null;
const list = <T>(dto: { ref: T }) => ({ type: 'array', items: dto.ref });

/**
 * Management, regulatory and accounting reports (JSON for the console's tabs,
 * CSV or Excel for export) and the console dashboard. Provider staff always get
 * their own provider and branch staff their branches, whatever the query says.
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

  @Get('reports/providers')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Providers to filter by (empty for provider staff)' })
  @ApiEnvelope(200, 'Providers', list(ReportProviderDto))
  async providers(
    @CurrentPrincipal() principal: Principal,
  ): Promise<ApiResult<Array<ApiDto<typeof ReportProviderDto>>>> {
    return this.ok(await this.reports.providerOptions(principal));
  }

  @Get('reports/overview')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Money lent and received in the period, with a trend; the book today' })
  @ApiEnvelope(200, 'Overview', OverviewDto)
  async overview(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RangeQuery)) query: z.infer<typeof RangeQuery>,
  ): Promise<ApiResult<ApiDto<typeof OverviewDto>>> {
    const scope = await this.reports.scope(principal, query.providerId);
    return this.ok(await this.reports.overview(scope, this.reports.range(query.from, query.to)));
  }

  @Get('reports/portfolio')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'The active book per provider, with PAR and fund position' })
  @ApiEnvelope(200, 'Portfolio', list(PortfolioRowDto))
  async portfolio(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ScopeQuery)) query: z.infer<typeof ScopeQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof PortfolioRowDto>>>> {
    return this.ok(await this.reports.portfolio(await this.reports.scope(principal, query.providerId)));
  }

  @Get('reports/aging')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'NBE asset classification and days-past-due buckets' })
  @ApiEnvelope(200, 'Aging', AgingDto)
  async aging(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(AgingQuery)) query: z.infer<typeof AgingQuery>,
  ): Promise<ApiResult<ApiDto<typeof AgingDto>>> {
    const { borrowers: _, ...report } = await this.reports.aging(await this.reports.scope(principal, query.providerId), {
      classification: query.class,
      q: query.q,
    });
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
    const rows = await this.reports.borrowerAging(await this.reports.scope(principal, query.providerId), {
      classification: query.class,
      q: query.q,
    });
    const start = (query.page - 1) * query.pageSize;
    return this.paginated(createPage(rows.slice(start, start + query.pageSize), rows.length, query));
  }

  @Get('reports/collections')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Posted receipts per value date, with totals and channels' })
  @ApiEnvelope(200, 'Collections', CollectionsDto)
  async collections(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RangeQuery)) query: z.infer<typeof RangeQuery>,
  ): Promise<ApiResult<ApiDto<typeof CollectionsDto>>> {
    const scope = await this.reports.scope(principal, query.providerId);
    return this.ok(await this.reports.collections(scope, this.reports.range(query.from, query.to)));
  }

  @Get('reports/income')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Income earned (ledger) against collected (receipts), per provider' })
  @ApiEnvelope(200, 'Income', list(IncomeRowDto))
  async income(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RangeQuery)) query: z.infer<typeof RangeQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof IncomeRowDto>>>> {
    this.reports.assertEveryBranch(principal);
    const scope = await this.reports.scope(principal, query.providerId);
    return this.ok(await this.reports.income(scope, this.reports.range(query.from, query.to)));
  }

  @Get('reports/disbursements')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'Disbursement attempts in the period, with what the bank did' })
  @ApiEnvelope(200, 'Disbursements', list(DisbursementReportRowDto))
  async disbursements(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RangeQuery)) query: z.infer<typeof RangeQuery>,
  ): Promise<ApiResult<Array<ApiDto<typeof DisbursementReportRowDto>>>> {
    const scope = await this.reports.scope(principal, query.providerId);
    const rows = await this.reports.disbursements(scope, this.reports.range(query.from, query.to));
    return this.ok(
      rows.map((r) => ({ ...r, requestedAt: r.requestedAt.toISOString(), completedAt: iso(r.completedAt) })),
    );
  }

  @Get('reports/fund-utilization')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: "How much of each provider's fund is at work" })
  @ApiEnvelope(200, 'Fund utilization', list(FundUtilizationRowDto))
  async fundUtilization(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(RangeQuery)) query: z.infer<typeof RangeQuery>,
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
    const scope = await this.reports.scope(principal, query.providerId);
    const report = await this.reports.regulatory(scope, this.reports.range(query.from, query.to), {
      q: query.q,
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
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
    return this.ok(await this.reports.productPerformance(await this.reports.scope(principal, query.providerId)));
  }

  @Get('reports/export')
  @RequirePermissions(lp('reports', 'read'))
  @ApiOperation({ summary: 'A report as CSV or Excel (audited)' })
  @ApiEnvelope(200, 'File', LendingFileDto)
  async export(
    @CurrentPrincipal() principal: Principal,
    @Query(zod(ExportQuery)) query: z.infer<typeof ExportQuery>,
  ): Promise<ApiResult<LendingFile>> {
    const scope = await this.reports.scope(principal, query.providerId);
    const r = this.reports.range(query.from, query.to);
    if (query.report === 'income' || query.report === 'fund-utilization') this.reports.assertEveryBranch(principal);
    await this.reports.recordExport(principal, {
      report: query.report,
      scope,
      from: r.from,
      to: r.to,
      q: query.q,
      classification: query.class,
    });
    const stamp = `${dayToIso(r.from)}_${dayToIso(r.to)}`;
    const now = dayToIso(today());

    switch (query.report) {
      case 'portfolio': {
        const rows = await this.reports.portfolio(scope);
        return this.ok(
          tableFile(
            query.format,
            `portfolio_${now}`,
            ['Provider', 'Active loans', 'Principal', 'Interest', 'Fees', 'Penalties', 'Tax', 'Total outstanding', 'Overdue principal', 'PAR 1+', 'PAR 30+', 'PAR 90+', 'NPL borrowers', 'Fund cash', 'Reserved', 'Accrued through'],
            rows.map((x) => [x.providerName, x.activeLoans, amountCell(x.principal), amountCell(x.interest), amountCell(x.fee), amountCell(x.penalty), amountCell(x.tax), amountCell(x.totalOutstanding), amountCell(x.overduePrincipal), amountCell(x.par1), amountCell(x.par30), amountCell(x.par90), x.nplBorrowers, x.cash === null ? '' : amountCell(x.cash), x.reserved === null ? '' : amountCell(x.reserved), x.accruedThrough ?? '']),
          ),
        );
      }
      case 'aging': {
        const { buckets } = await this.reports.aging(scope, { classification: null, q: null });
        return this.ok(
          tableFile(
            query.format,
            `aging_${now}`,
            ['Days past due', 'Loans', 'Principal', 'Total outstanding'],
            buckets.map((x) => [x.bucket, x.loans, amountCell(x.principal), amountCell(x.totalOutstanding)]),
          ),
        );
      }
      case 'collections': {
        const { rows, total } = await this.reports.collections(scope, r);
        return this.ok(
          tableFile(
            query.format,
            `collections_${stamp}`,
            ['Date', 'Receipts', 'Amount', 'Principal', 'Interest', 'Fees', 'Penalties', 'Tax', 'Overpayment'],
            [...rows, total].map((x) => [x.date, x.receipts, amountCell(x.amount), amountCell(x.principal), amountCell(x.interest), amountCell(x.fee), amountCell(x.penalty), amountCell(x.tax), amountCell(x.excess)]),
          ),
        );
      }
      case 'income': {
        const rows = await this.reports.income(scope, r);
        return this.ok(
          tableFile(
            query.format,
            `income_${stamp}`,
            ['Provider', 'Interest earned', 'Fees earned', 'Penalties earned', 'Write-offs', 'Net income', 'Interest collected', 'Fees collected', 'Penalties collected', 'Tax charged', 'Tax collected'],
            rows.map((x) => [x.providerName, amountCell(x.interestEarned), amountCell(x.feeEarned), amountCell(x.penaltyEarned), amountCell(x.writeOffs), amountCell(x.netIncome), amountCell(x.interestCollected), amountCell(x.feeCollected), amountCell(x.penaltyCollected), amountCell(x.taxCharged), amountCell(x.taxCollected)]),
          ),
        );
      }
      case 'disbursements': {
        const rows = await this.reports.disbursements(scope, r);
        return this.ok(
          tableFile(
            query.format,
            `disbursements_${stamp}`,
            ['Requested at', 'Completed at', 'Loan', 'Provider', 'Product', 'Borrower phone', 'Borrower name', 'Credit account', 'Amount', 'Disbursement status', 'Loan status', 'CBS reference', 'HTTP status', 'Error'],
            rows.map((x) => [x.requestedAt.toISOString(), iso(x.completedAt) ?? '', x.loanNumber, x.provider, x.product, x.borrowerPhone, x.borrowerName ?? '', x.account, amountCell(x.amount), x.status, x.loanStatus, x.cbsReference ?? '', x.httpStatus ?? '', x.error ?? '']),
          ),
        );
      }
      case 'classification': {
        const { classification } = await this.reports.aging(scope, { classification: null, q: null });
        return this.ok(
          tableFile(
            query.format,
            `nbe-classification_${now}`,
            ['Provider', ...NBE_CLASSES.flatMap((c) => [`${c.label} loans`, `${c.label} principal`, `${c.label} outstanding`]), 'Total loans', 'Total principal', 'Total outstanding'],
            classification.map((x) => [
              x.providerName,
              ...NBE_CLASSES.flatMap((c) => [x.classes[c.key].loans, amountCell(x.classes[c.key].principal), amountCell(x.classes[c.key].outstanding)]),
              x.total.loans,
              amountCell(x.total.principal),
              amountCell(x.total.outstanding),
            ]),
          ),
        );
      }
      case 'borrower-aging': {
        const rows = await this.reports.borrowerAging(scope, { classification: query.class, q: query.q });
        return this.ok(
          tableFile(
            query.format,
            `borrower-aging_${now}`,
            ['Borrower name', 'Phone', 'Accounts', 'Providers', 'Loans', 'Days past due', 'Classification', 'Principal', 'Interest', 'Fees', 'Penalties', 'Tax', 'Overdue principal', 'Total outstanding'],
            rows.map((x) => [x.borrowerName ?? '', x.phoneNumber, x.accounts.join(' '), x.providers.join('; '), x.loanNumbers.join(' '), x.daysPastDue, nbeLabel(x.classification), amountCell(x.principal), amountCell(x.interest), amountCell(x.fee), amountCell(x.penalty), amountCell(x.tax), amountCell(x.overduePrincipal), amountCell(x.totalOutstanding)]),
          ),
        );
      }
      case 'fund-utilization': {
        const rows = await this.reports.fundUtilization(scope, r);
        return this.ok(
          tableFile(
            query.format,
            `fund-utilization_${stamp}`,
            ['Provider', 'Capital', 'Loan fund (cash)', 'Reserved for pending disbursements', 'Available to lend', 'Principal outstanding', 'Utilization %', 'Disbursed in period', 'Principal recovered in period'],
            rows.map((x) => [x.providerName, amountCell(x.capital), amountCell(x.cash), amountCell(x.reserved), amountCell(x.available), amountCell(x.principalOutstanding), x.utilization === null ? '' : (x.utilization * 100).toFixed(2), amountCell(x.disbursed), amountCell(x.principalRecovered)]),
          ),
        );
      }
      case 'regulatory': {
        const { rows, documentTypes } = await this.reports.regulatory(scope, r, { q: query.q });
        return this.ok(
          tableFile(
            query.format,
            `nbe-loan-register_${stamp}`,
            ['First name', 'Middle name', 'Last name', 'Phone', 'Account', 'Region', 'City', 'Occupation', 'Net monthly income', ...documentTypes.map((t) => t.name), 'Loan account ref no', 'Provider', 'Loan product', 'Application amount', 'Approved/disbursed amount', 'Disbursement date', 'Maturity date', 'Duration (days)', 'Repayment frequency', 'Interest rate', 'Service charge', 'Outstanding balance', 'Days past due', 'Loan classification', 'Settlement date', 'Loan cycle', 'Credit score'],
            rows.map((x) => [x.firstName, x.middleName, x.lastName, x.phoneNumber, x.account, x.region, x.city, x.occupation, x.monthlyIncome ?? '', ...documentTypes.map((t) => x.documents[t.id] ?? ''), x.loanNumber, x.provider, x.product, amountCell(x.applicationAmount), amountCell(x.approvedAmount), x.disbursementDate, x.maturityDate ?? '', x.durationDays ?? '', x.repaymentFrequency, x.interestRate, x.serviceCharge, amountCell(x.outstanding), x.daysPastDue, x.classification, x.settlementDate ?? '', x.loanCycle, x.creditScore ?? '']),
          ),
        );
      }
      case 'receipts': {
        const rows = await this.reports.receipts(scope, r);
        return this.ok(
          tableFile(
            query.format,
            `receipts_${stamp}`,
            ['Receipt', 'Value date', 'Received at', 'Loan', 'Provider', 'Borrower phone', 'Borrower name', 'Channel', 'External reference', 'Amount', 'Principal', 'Interest', 'Fees', 'Penalties', 'Tax', 'Overpayment', 'Status', 'Reversed at', 'Reversal reason'],
            rows.map((x) => [x.receiptNo, dayToIso(x.valueDay), x.receivedAt.toISOString(), x.loanNumber, x.provider, x.borrowerPhone, x.borrowerName ?? '', x.channel, x.externalReference ?? '', amountCell(x.amount), amountCell(x.principal), amountCell(x.interest), amountCell(x.fee), amountCell(x.penalty), amountCell(x.tax), amountCell(x.excess), x.status, iso(x.reversedAt) ?? '', x.reversalReason ?? '']),
          ),
        );
      }
      case 'loans': {
        const rows = await this.reports.loanBook(scope);
        const day = (d: number | null) => (d === null ? '' : dayToIso(d));
        return this.ok(
          tableFile(
            query.format,
            `loan-book_${now}`,
            ['Loan', 'Status', 'Provider', 'Product', 'Borrower phone', 'Borrower name', 'Principal', 'Disbursed', 'Maturity', 'Principal outstanding', 'Interest outstanding', 'Fee outstanding', 'Penalty outstanding', 'Tax outstanding', 'Overpayment held', 'Days past due', 'Interest accrued', 'Principal paid', 'Written off', 'Accrued through'],
            rows.map((x) => [x.loanNumber, x.status, x.provider, x.product, x.borrowerPhone, x.borrowerName ?? '', amountCell(x.principalAmount), day(x.disbursementDay), day(x.maturityDay), amountCell(x.principal), amountCell(x.interest), amountCell(x.fee), amountCell(x.penalty), amountCell(x.tax), amountCell(x.credit), x.daysPastDue, amountCell(x.interestAccrued), amountCell(x.principalPaid), amountCell(x.writtenOff), day(x.accruedThroughDay)]),
          ),
        );
      }
    }
  }
}
