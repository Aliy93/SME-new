import { Inject, Injectable } from '@nestjs/common';
import type { Principal } from '#core/application/security/principal.js';
import { AuthorizationService } from '#modules/authorization/application/authorization.service.js';
import { lp, type LendingArea } from '#modules/lending/domain/access/lending-permissions.js';
import { dayToIso, isoToDay, today, type Day } from '#modules/lending/domain/business-date.js';
import { ApiError } from '#modules/lending/domain/errors.js';
import { normalizePhone } from '#modules/lending/domain/format.js';
import { trendGranularity, type NbeClass } from '#modules/lending/domain/report-helpers.js';
import { consolePages } from '#modules/lending/kernel/application/console-pages.js';
import { LendingAuditTrail } from '#modules/lending/kernel/application/lending-audit-trail.js';
import { LendingEnvironment } from '#modules/lending/kernel/application/lending-environment.js';
import { StaffAccess } from '#modules/lending/kernel/application/staff-access.js';
import { assertEveryBranch, providerScopeOf } from '#modules/lending/kernel/application/staff-scope.js';
import {
  aging,
  borrowerAging,
  classification,
  collections,
  dashboardMovement,
  fundUtilization,
  incomeRow,
  loanStatusSummary,
  overview,
  portfolio,
  productPerformance,
  regulatoryRow,
  sumClassification,
  type ActiveLoanRow,
  type Allocation,
  type PortfolioRow,
} from '../domain/report-figures.js';
import { REPORT_QUERIES, type ReportQueries, type ReportScope } from './ports/report-queries.port.js';

/** The longest range any report accepts. */
export const MAX_RANGE_DAYS = 3660;

export interface ReportRange {
  from: Day;
  to: Day;
}

const EVERYTHING: ReportScope = { providerId: null, branches: null };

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
  ) {}

  async scope(principal: Principal, requested?: string | null): Promise<ReportScope> {
    const own = await this.access.scopeOf(principal);
    return { ...own, providerId: own.providerId ?? (requested || null) };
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

  async overview(scope: ReportScope, r: ReportRange) {
    const [disbursed, borrowers, collected, book, providers, loans] = await Promise.all([
      this.queries.disbursedByDay(r.from, r.to, scope),
      this.queries.borrowersDisbursed(r, scope),
      this.queries.collectedByDay(r.from, r.to, scope),
      this.portfolio(scope),
      this.queries.providers(scope),
      this.queries.activeLoans(scope),
    ]);
    const classes = sumClassification(classification(providers, loans));
    return {
      ...overview(r.from, r.to, trendGranularity(r.from, r.to), disbursed, borrowers, collected),
      portfolio: book,
      classification: classes,
    };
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
    return borrowerAging(loans, { classification: filter.classification, q, phone: q ? normalizePhone(q) : '' });
  }

  async collections(scope: ReportScope, r: ReportRange) {
    const [days, byChannel] = await Promise.all([
      this.queries.collectedByDay(r.from, r.to, scope),
      this.queries.collectedByChannel(r.from, r.to, scope),
    ]);
    return { ...collections(days), byChannel };
  }

  receipts(scope: ReportScope, r: ReportRange) {
    return this.queries.receipts(r.from, r.to, scope);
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

  disbursements(scope: ReportScope, r: ReportRange) {
    return this.queries.disbursementAttempts(r.from, r.to, scope);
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
      this.queries.regulatoryLoans(r.from, r.to, scope, { q, phone: q ? normalizePhone(q) : null }, options),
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

  loanBook(scope: ReportScope) {
    return this.queries.loanBook(scope);
  }

  recordExport(
    principal: Principal,
    details: { report: string; scope: ReportScope; from: Day; to: Day; q?: string | null; classification?: string | null },
  ): Promise<void> {
    return this.audit.record({
      actorId: principal.userId,
      actorName: principal.username,
      action: 'REPORT_EXPORTED',
      details: {
        report: details.report,
        providerId: details.scope.providerId,
        ...(details.scope.branches ? { branches: details.scope.branches } : {}),
        from: dayToIso(details.from),
        to: dayToIso(details.to),
        ...(details.q ? { q: details.q } : {}),
        ...(details.classification ? { classification: details.classification } : {}),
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

    const [book, counts, disbursed, collected, funds, loans, statusCounts, products] = await Promise.all([
      this.portfolio(scope),
      this.queries.dashboardCounts(scope, own.providerId),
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
      counts.unknownDisbursements > 0 && can('disbursements')
        ? { kind: 'UNKNOWN_DISBURSEMENTS', count: counts.unknownDisbursements, href: consolePages.disbursements('UNKNOWN') }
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
