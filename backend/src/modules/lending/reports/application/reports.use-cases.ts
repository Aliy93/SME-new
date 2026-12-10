import { Inject, Injectable } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { lp, type LendingArea } from '#modules/lending/domain/access/lending-permissions.js';
import { dayToIso, isoToDay, today, type Day } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { phoneSearchTerm } from '#modules/lending/domain/format.js';
import { branchesOfUnits, type StaffUnit } from '#modules/lending/domain/branches.js';
import { trendGranularity, type NbeClass } from '#modules/lending/domain/report-helpers.js';
import {
  BRANCH_DIRECTORY,
  type BranchDirectory,
} from '#modules/lending/kernel/application/ports/branch-directory.port.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingEnvironment } from '#modules/lending/kernel/application/lending-environment.js';
import { LendingSettings } from '#modules/lending/kernel/application/lending-settings.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { assertEveryBranch, providerScopeOf, unitsOf } from '#modules/lending/kernel/application/staff-scope.js';
import { bookHeadline } from '../domain/book-figures.js';
import { principalPositions } from '../domain/principal-series.js';
import {
  accruedThrough,
  aging,
  borrowerAging,
  classification,
  collections,
  dashboardMovement,
  fundUtilization,
  incomeRow,
  loanStatusSummary,
  movementTotals,
  overview,
  portfolio,
  productPerformance,
  regulatoryRow,
  sumClassification,
  type ActiveLoanRow,
  type Allocation,
  type PortfolioRow,
} from '../domain/report-figures.js';
import { loanReportRow } from '../domain/report-rows.js';
import {
  REPORT_QUERIES,
  type DISBURSEMENT_SORTS,
  type DisbursementReportFilter,
  type LOAN_SORTS,
  type LoanReportFilter,
  type REPAYMENT_SORTS,
  type RepaymentReportFilter,
  type ReportPaging,
  type ReportQueries,
  type ReportScope,
  type ReportSort,
} from './ports/report-queries.port.js';

/** The longest range any report accepts. */
export const MAX_RANGE_DAYS = 3660;

export interface ReportRange {
  from: Day;
  to: Day;
}

const EVERYTHING: ReportScope = { providerId: null, branches: null };

/** A report filter as asked for: the search as typed, read as a phone number here. */
type Searched<F extends { q: string | null; phone: string | null }> = Omit<F, 'phone'>;

function searchOf<F extends { q: string | null }>(filter: F): F & { phone: string | null } {
  const q = filter.q?.trim() || null;
  return { ...filter, q, phone: q ? phoneSearchTerm(q) : null };
}

const sumAllocation = (days: readonly Allocation[]) =>
  days.reduce(
    (t, d) => ({
      amount: t.amount + d.amount,
      principal: t.principal + d.principal,
      interest: t.interest + d.interest,
      fee: t.fee + d.fee,
      penalty: t.penalty + d.penalty,
      tax: t.tax + d.tax,
      excess: t.excess + d.excess,
    }),
    { amount: 0, principal: 0, interest: 0, fee: 0, penalty: 0, tax: 0, excess: 0 },
  );

/**
 * Management, regulatory and accounting reports, and the console dashboard.
 * Provider staff always get their own provider and branch staff their own
 * branches, whatever they ask for. A provider's fund and ledger have no
 * branches: branch staff do not see them.
 */
@Injectable()
export class ReportsUseCases {
  constructor(
    @Inject(REPORT_QUERIES) private readonly queries: ReportQueries,
    private readonly audit: LendingAuditTrail,
    private readonly environment: LendingEnvironment,
    private readonly authorization: AuthorizationService,
    private readonly access: StaffAccess,
    @Inject(BRANCH_DIRECTORY) private readonly branches: BranchDirectory,
    private readonly settings: LendingSettings,
  ) {}

  /**
   * What a report covers. Provider staff get their own provider and branch
   * staff their own branches, whatever they ask for; anyone may narrow a report
   * to one branch or district, and it is cut down to the branches they see.
   */
  async scope(principal: Principal, requested?: string | null, unit?: StaffUnit | null): Promise<ReportScope> {
    const own = await this.access.scopeOf(principal);
    const scope: ReportScope = { ...own, providerId: own.providerId ?? (requested || null) };
    if (!unit) return scope;
    const known = unit.kind === 'DISTRICT' ? await this.branches.branches() : [];
    const wanted = branchesOfUnits([unit], known);
    const seen = own.branches;
    return { ...scope, branches: seen ? wanted.filter((code) => seen.includes(code)) : wanted };
  }

  /**
   * What the report screen offers this person: their providers, the branches
   * and districts they may narrow to, and the days the periods are counted from.
   */
  async options(principal: Principal, locale?: string) {
    const own = await this.access.scopeOf(principal);
    const [providers, branches, districts, first] = await Promise.all([
      this.providerOptions(principal),
      this.branches.branches(locale),
      this.branches.districts(locale),
      this.queries.firstDisbursementDay(own),
    ]);
    const seen = own.branches;
    const myDistricts = new Set((unitsOf(principal) ?? []).filter((u) => u.kind === 'DISTRICT').map((u) => u.code));
    return {
      businessDate: dayToIso(today()),
      firstDay: first === null ? null : dayToIso(first),
      providers,
      everyBranch: seen === null,
      branches: (seen ? branches.filter((b) => seen.includes(b.code)) : branches).map((b) => ({
        code: b.code,
        name: b.name,
        district: b.district,
        active: b.active,
      })),
      districts: seen ? districts.filter((d) => myDistricts.has(d.code)) : districts,
    };
  }

  /** For the reports drawn from a provider's accounts. */
  assertEveryBranch(principal: Principal): void {
    assertEveryBranch(principal);
  }

  /** A period no longer than ten years, start before end. */
  range(from: Day, to: Day): ReportRange {
    if (from > to) throw new ApiError(400, 'The start date is after the end date.', 'from');
    if (to - from > MAX_RANGE_DAYS) throw new ApiError(400, 'Choose a range of at most ten years.', 'from');
    return { from, to };
  }

  /** The providers a person may filter by (none for provider staff, who see only their own). */
  async providerOptions(principal: Principal) {
    if (providerScopeOf(principal)) return [];
    return (await this.queries.providers(EVERYTHING)).map((p) => ({ id: p.id, name: p.name }));
  }

  async portfolio(scope: ReportScope): Promise<PortfolioRow[]> {
    const [providers, loans, cash] = await Promise.all([
      this.queries.providers(scope),
      this.queries.activeLoans(scope),
      scope.branches ? Promise.resolve(null) : this.queries.accountBalances(scope, ['CASH']),
    ]);
    return portfolio(providers, loans, cash && new Map(cash.map((c) => [c.providerId, c.balance])));
  }

  /** Money lent and received in the period, with a trend; the book today, and how it is classified. */
  async overview(scope: ReportScope, r: ReportRange) {
    const [disbursed, borrowers, collected, providers, loans] = await Promise.all([
      this.queries.disbursedByDay(r.from, r.to, scope),
      this.queries.borrowersDisbursed(r, scope),
      this.queries.collectedByDay(r.from, r.to, scope),
      this.queries.providers(scope),
      this.queries.activeLoans(scope),
    ]);
    return {
      ...overview(r.from, r.to, trendGranularity(r.from, r.to), disbursed, borrowers, collected),
      book: bookHeadline(loans),
      classification: sumClassification(classification(providers, loans)),
      accruedThrough: accruedThrough(loans),
    };
  }

  /** The figures above every report: lent and received in the period; outstanding, overdue and NPL today. */
  async summary(scope: ReportScope, r: ReportRange) {
    const [disbursed, borrowers, collected, loans] = await Promise.all([
      this.queries.disbursedByDay(r.from, r.to, scope),
      this.queries.borrowersDisbursed(r, scope),
      this.queries.collectedByDay(r.from, r.to, scope),
      this.queries.activeLoans(scope),
    ]);
    return {
      ...movementTotals(disbursed, borrowers, collected),
      book: bookHeadline(loans),
      accruedThrough: accruedThrough(loans),
    };
  }

  /** Loans paid out in the period, one page of them, with figures over all of them. */
  async loans(
    scope: ReportScope,
    filter: Searched<LoanReportFilter>,
    sort: ReportSort<(typeof LOAN_SORTS)[number]>,
    page: ReportPaging,
  ) {
    const { rows, total, totals } = await this.queries.loanReport(scope, searchOf(filter), sort, page);
    return {
      rows: rows.map(loanReportRow),
      total,
      totals: {
        ...totals,
        totalOutstanding: totals.principal + totals.interest + totals.fee + totals.penalty + totals.tax,
      },
    };
  }

  /** Receipts with a value date in the period, posted or reversed. */
  repayments(
    scope: ReportScope,
    filter: Searched<RepaymentReportFilter>,
    sort: ReportSort<(typeof REPAYMENT_SORTS)[number]>,
    page: ReportPaging,
  ) {
    return this.queries.repaymentReport(scope, searchOf(filter), sort, page);
  }

  /** Each loan's payout: paid out in the period, or asked for in it and not paid. */
  disbursements(
    scope: ReportScope,
    filter: Searched<DisbursementReportFilter>,
    sort: ReportSort<(typeof DISBURSEMENT_SORTS)[number]>,
    page: ReportPaging,
  ) {
    return this.queries.disbursementReport(scope, searchOf(filter), sort, page);
  }

  /** Classification per provider and in total, DPD buckets, and borrowers by worst arrears. */
  async aging(scope: ReportScope, filter: { classification: NbeClass | null; q: string | null }) {
    const [providers, loans] = await Promise.all([this.queries.providers(scope), this.queries.activeLoans(scope)]);
    const classes = classification(providers, loans);
    return {
      classification: classes,
      total: sumClassification(classes),
      buckets: aging(loans),
      borrowers: this.borrowersIn(loans, filter),
    };
  }

  async borrowerAging(scope: ReportScope, filter: { classification: NbeClass | null; q: string | null }) {
    return this.borrowersIn(await this.queries.activeLoans(scope), filter);
  }

  private borrowersIn(loans: readonly ActiveLoanRow[], filter: { classification: NbeClass | null; q: string | null }) {
    const q = filter.q?.trim() || null;
    return borrowerAging(loans, { classification: filter.classification, q, phone: (q && phoneSearchTerm(q)) ?? '' });
  }

  /** Receipts per provider and value date, with the principal still owed at the end of each day. */
  async collections(scope: ReportScope, r: ReportRange) {
    const providers = await this.queries.providers(scope);
    const [perProvider, movements, byChannel] = await Promise.all([
      Promise.all(
        providers.map(async (provider) => ({
          provider,
          days: await this.queries.collectedByDay(r.from, r.to, { ...scope, providerId: provider.id }),
        })),
      ),
      this.queries.principalMovements(scope, r.to),
      this.queries.collectedByChannel(r.from, r.to, scope),
    ]);
    const asked = perProvider.flatMap(({ provider, days }) => days.map((d) => ({ providerId: provider.id, day: d.day })));
    return { ...collections(perProvider, principalPositions(movements, asked)), byChannel };
  }

  async income(scope: ReportScope, r: ReportRange) {
    const providers = await this.queries.providers(scope);
    return Promise.all(
      providers.map(async (p) => {
        const [earned, collected] = await Promise.all([
          this.queries.earned(r.from, r.to, p.id),
          this.queries.collectedByDay(r.from, r.to, { ...scope, providerId: p.id }),
        ]);
        return incomeRow(p, earned, sumAllocation(collected));
      }),
    );
  }

  async fundUtilization(scope: ReportScope, r: ReportRange) {
    const [book, capital] = await Promise.all([this.portfolio(scope), this.queries.accountBalances(scope, ['CAPITAL'])]);
    return Promise.all(
      book.map(async (p) => {
        const [disbursed, collected] = await Promise.all([
          this.queries.disbursedByDay(r.from, r.to, { ...scope, providerId: p.providerId }),
          this.queries.collectedByDay(r.from, r.to, { ...scope, providerId: p.providerId }),
        ]);
        return fundUtilization(p, {
          capital: capital.find((c) => c.providerId === p.providerId)?.balance ?? 0,
          disbursed: disbursed.reduce((sum, d) => sum + d.amount, 0),
          principalRecovered: collected.reduce((sum, c) => sum + c.principal, 0),
        });
      }),
    );
  }

  /** Every loan disbursed in the period, one row each, in the National Bank's register shape. */
  async regulatory(scope: ReportScope, r: ReportRange, options: { q: string | null; skip?: number; take?: number }) {
    const q = options.q?.trim() || null;
    const [{ loans, total }, documentTypes] = await Promise.all([
      this.queries.regulatoryLoans(r.from, r.to, scope, { q, phone: q ? phoneSearchTerm(q) : null }, options),
      this.queries.registerDocumentTypes(),
    ]);
    const borrowerIds = [...new Set(loans.map((l) => l.borrowerId))];
    const [documents, history] = await Promise.all([
      this.queries.approvedTextDocuments(
        borrowerIds,
        documentTypes.map((t) => t.id),
      ),
      this.queries.disbursedHistory(borrowerIds),
    ]);
    const docsOf = new Map<string, Record<string, string>>();
    for (const d of documents) {
      const byType = docsOf.get(d.borrowerId) ?? {};
      byType[d.documentTypeId] = d.value;
      docsOf.set(d.borrowerId, byType);
    }
    const historyOf = new Map<string, Array<{ id: string; providerId: string }>>();
    for (const h of history) {
      const list = historyOf.get(h.borrowerId) ?? [];
      list.push(h);
      historyOf.set(h.borrowerId, list);
    }
    return {
      documentTypes,
      total,
      rows: loans.map((l) => regulatoryRow(l, docsOf.get(l.borrowerId) ?? {}, historyOf.get(l.borrowerId) ?? [])),
    };
  }

  async productPerformance(scope: ReportScope) {
    const [products, groups, active] = await Promise.all([
      this.queries.products(scope),
      this.queries.disbursedGroups(scope),
      this.queries.activeLoans(scope),
    ]);
    return productPerformance(products, groups, active);
  }

  /** Every export is recorded: who took which reports, of what, with which filters. */
  recordExport(
    principal: Principal,
    details: {
      report: string;
      /** The reports of a workbook. */
      sheets?: readonly string[];
      scope: ReportScope;
      from: Day;
      to: Day;
      q?: string | null;
      filters?: Record<string, string | null | undefined>;
    },
  ): Promise<void> {
    const filters = Object.fromEntries(Object.entries(details.filters ?? {}).filter(([, v]) => !!v));
    return this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'REPORT_EXPORTED',
      details: {
        report: details.report,
        ...(details.sheets ? { sheets: [...details.sheets] } : {}),
        providerId: details.scope.providerId,
        ...(details.scope.branches ? { branches: [...details.scope.branches] } : {}),
        from: dayToIso(details.from),
        to: dayToIso(details.to),
        ...(details.q ? { q: details.q } : {}),
        ...filters,
      },
    });
  }

  /**
   * The console's home: the book today, money moved today and this month, the
   * last fortnight, what needs attention (only what this person may open),
   * products and loan status. Pending approvals come from AppCore's approvals
   * summary, which the console already reads.
   */
  async dashboard(principal: Principal, requested: string | null) {
    const own = await this.access.scopeOf(principal);
    const providers = own.providerId ? [] : await this.queries.providers(EVERYTHING);
    const scope = {
      ...own,
      providerId: own.providerId ?? providers.find((p) => p.id === requested)?.id ?? null,
    };
    const everyBranch = own.branches === null;
    const T = today();
    const monthStart = isoToDay(`${dayToIso(T).slice(0, 8)}01`);
    const since = Math.min(T - 13, monthStart);

    const reviewHours = await this.settings.documentReviewHours();
    const [book, counts, disbursed, collected, funds, loans, statusCounts, products] = await Promise.all([
      this.portfolio(scope),
      this.queries.dashboardCounts(
        scope,
        own.providerId,
        reviewHours > 0 ? new Date(Date.now() - reviewHours * 3_600_000) : null,
      ),
      this.queries.disbursedByDay(since, T, scope),
      this.queries.collectedByDay(since, T, scope),
      everyBranch
        ? this.queries.accountBalances(scope, ['CAPITAL', 'TAX_PAYABLE', 'TAX_RECEIVABLE'])
        : Promise.resolve([]),
      this.queries.activeLoans(scope),
      this.queries.loanStatusCounts(scope),
      this.productPerformance(scope),
    ]);
    const fund = (key: string) => funds.filter((f) => f.systemKey === key).reduce((sum, f) => sum + f.balance, 0);
    const taxPayable = fund('TAX_PAYABLE');
    const totals = book.reduce(
      (t, r) => ({
        loans: t.loans + r.activeLoans,
        principal: t.principal + r.principal,
        interest: t.interest + r.interest,
        fee: t.fee + r.fee,
        penalty: t.penalty + r.penalty,
        tax: t.tax + r.tax,
        outstanding: t.outstanding + r.totalOutstanding,
        overduePrincipal: t.overduePrincipal + r.overduePrincipal,
        par30: t.par30 + r.par30,
        par1: t.par1 + r.par1,
        npl: t.npl + r.nplBorrowers,
        available: t.available + ((r.cash ?? 0) - (r.reserved ?? 0)),
      }),
      { loans: 0, principal: 0, interest: 0, fee: 0, penalty: 0, tax: 0, outstanding: 0, overduePrincipal: 0, par30: 0, par1: 0, npl: 0, available: 0 },
    );
    const statuses = loanStatusSummary(statusCounts, loans.filter((l) => l.daysPastDue > 0).length);
    const can = (area: LendingArea) => this.authorization.can(principal, lp(area, 'read'));
    const attention = [
      counts.submittedApplications > 0 && can('applications')
        ? { kind: 'APPLICATIONS', count: counts.submittedApplications, href: consolePages.applications }
        : null,
      counts.pendingDocuments > 0 && can('documents')
        ? { kind: 'DOCUMENTS', count: counts.pendingDocuments, href: consolePages.documents }
        : null,
      // Past the review-time target: borrowers were told to expect an answer by now.
      counts.overdueDocuments > 0 && can('documents')
        ? { kind: 'DOCUMENTS_OVERDUE', count: counts.overdueDocuments, href: consolePages.documentsOverdue }
        : null,
      counts.unknownDisbursements > 0 && can('disbursements')
        ? { kind: 'UNKNOWN_DISBURSEMENTS', count: counts.unknownDisbursements, href: consolePages.disbursements('UNKNOWN') }
        : null,
      // Booked although the bank did not confirm the payout: reconciliation decides.
      counts.unconfirmedDisbursements > 0 && can('disbursements')
        ? {
            kind: 'UNCONFIRMED_DISBURSEMENTS',
            count: counts.unconfirmedDisbursements,
            href: consolePages.disbursements('UNCONFIRMED'),
          }
        : null,
      counts.queuedDisbursements > 0 && can('disbursements')
        ? { kind: 'QUEUED_DISBURSEMENTS', count: counts.queuedDisbursements, href: consolePages.disbursements('PENDING') }
        : null,
    ].filter((x) => x !== null);

    return {
      businessDate: dayToIso(T),
      monthStart: dayToIso(monthStart),
      providerId: scope.providerId,
      providers: providers.map((p) => ({ id: p.id, name: p.name })),
      devSwitches: this.environment.activeDevSwitches(),
      attention,
      canSeeAccounting: everyBranch && can('accounting'),
      canSeeReports: can('reports'),
      totals: { ...totals, available: everyBranch ? totals.available : null },
      portfolio: book,
      movement: dashboardMovement(T, monthStart, disbursed, collected),
      lentToDate: counts.lentToDate,
      borrowersServed: counts.borrowersServed,
      fund: everyBranch
        ? {
            ledgerBalanced: counts.ledgerBalanced,
            capital: fund('CAPITAL'),
            taxPayable,
            taxCollectedUnremitted: taxPayable - fund('TAX_RECEIVABLE'),
          }
        : null,
      statuses,
      products,
    };
  }
}
