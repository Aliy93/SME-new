import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { isDebitNormal } from '#modules/lending/domain/accounting/chart.js';
import { dateFromDay, dayFromDate, dayStart, type Day } from '#modules/lending/domain/business-date.js';
import { toCents } from '#modules/lending/domain/money.js';
import { borrowersIn, recordsIn } from '#modules/lending/kernel/infrastructure/staff-scope.where.js';
import { standingRule, type LoanStanding } from '../domain/book-figures.js';
import type { PrincipalMovement } from '../domain/principal-series.js';
import type {
  ActiveLoanRow,
  CollectedDay,
  DisbursedDay,
  RegulatoryLoan,
  ReportProvider,
} from '../domain/report-figures.js';
import {
  outcomeStatuses,
  payoutOutcome,
  PAYOUT_OUTCOMES,
  type LoanReportRecord,
  type PayoutOutcome,
} from '../domain/report-rows.js';
import type {
  DashboardCounts,
  DISBURSEMENT_SORTS,
  DisbursementReportFilter,
  DisbursementReportRow,
  DisbursementReportTotals,
  LOAN_SORTS,
  LoanReportFilter,
  LoanReportTotals,
  REPAYMENT_SORTS,
  RepaymentReportFilter,
  RepaymentReportRow,
  RepaymentReportTotals,
  ReportPage,
  ReportPaging,
  ReportQueries,
  ReportScope,
  ReportSearch,
  ReportSort,
  SortDir,
} from '../application/ports/report-queries.port.js';

/** SQL Server refuses a statement with more than ~2100 parameters, so long `IN` lists are split. */
const IN_CHUNK = 1000;

function chunks<T>(items: readonly T[], size = IN_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Paid out, and not returned by the bank since. */
const DISBURSED = { disbursementDate: { not: null }, status: { not: 'REVERSED' } } as const;
/** What is kept per provider (accounts, products), whatever the branch. */
const ofProvider = (scope: ReportScope) => (scope.providerId ? { providerId: scope.providerId } : {});
/** Loans and applications. */
const scoped = (scope: ReportScope) => recordsIn(scope);
const loanScoped = (scope: ReportScope) => ({ loan: recordsIn(scope) });
const period = (from: Day, to: Day) => ({ gte: dateFromDay(from), lte: dateFromDay(to) });
/** A timestamp column within business days `from`–`to`. */
const instants = (from: Day, to: Day) => ({ gte: dayStart(from), lt: dayStart(to + 1) });
const dayOrNull = (d: Date | null) => (d ? dayFromDate(d) : null);
const and = <T>(...conditions: Array<T | null | undefined | false>): { AND: T[] } => ({
  AND: conditions.filter((c): c is T => !!c),
});

/**
 * A borrower by name, any phone number they ever signed in with, or any
 * account the bank confirmed is theirs: a loan paid to an old account, or a
 * borrower who changed SIM, is still found.
 */
function borrowerSearch(search: ReportSearch): Prisma.BorrowerWhereInput[] {
  if (!search.q) return [];
  const phone = search.phone || search.q;
  return [
    { fullName: { contains: search.q } },
    { phoneNumber: { contains: phone } },
    { phones: { some: { phoneNumber: { contains: phone } } } },
    { accounts: { some: { accountNumber: { contains: search.q } } } },
  ];
}

/** Loans by number, the account they were paid to, or their borrower. */
function loanSearch(search: ReportSearch): Prisma.LoanWhereInput | null {
  if (!search.q) return null;
  return {
    OR: [
      { loanNumber: { contains: search.q } },
      { disbursementAccount: { contains: search.q } },
      ...borrowerSearch(search).map((borrower) => ({ borrower })),
    ],
  };
}

/** The loans a standing holds, each provider by its own NPL threshold. */
function standingWhere(standing: LoanStanding, providers: readonly ReportProvider[]): Prisma.LoanWhereInput {
  if (standing === 'PAID_OFF' || standing === 'WRITTEN_OFF') return { status: standing };
  return {
    OR: providers.map((p) => {
      const rule = standingRule(standing, p.nplThresholdDays);
      return {
        providerId: p.id,
        status: rule.status,
        daysPastDue: {
          ...(rule.minDays === undefined ? {} : { gte: rule.minDays }),
          ...(rule.maxDays === undefined ? {} : { lt: rule.maxDays }),
        },
      };
    }),
  };
}

type LoanSort = (typeof LOAN_SORTS)[number];
type RepaymentSort = (typeof REPAYMENT_SORTS)[number];
type DisbursementSort = (typeof DISBURSEMENT_SORTS)[number];

/** The order of a report, then a unique column: SQL Server returns ties in any order, and pages would overlap. */
function loanOrder(sort: ReportSort<LoanSort>): Prisma.LoanOrderByWithRelationInput[] {
  const dir: SortDir = sort.dir;
  const first: Record<LoanSort, Prisma.LoanOrderByWithRelationInput> = {
    disbursed: { disbursementDate: dir },
    maturity: { maturityDate: dir },
    principal: { principalAmount: dir },
    outstanding: { principalOutstanding: dir },
    dpd: { daysPastDue: dir },
    loan: { loanNumber: dir },
    provider: { provider: { name: dir } },
    borrower: { borrower: { fullName: dir } },
  };
  return sort.field === 'loan' ? [first.loan] : [first[sort.field], { loanNumber: 'desc' }];
}

function repaymentOrder(sort: ReportSort<RepaymentSort>): Prisma.RepaymentOrderByWithRelationInput[] {
  const dir = sort.dir;
  switch (sort.field) {
    case 'amount':
      return [{ amount: dir }, { receiptNo: 'desc' }];
    case 'loan':
      return [{ loan: { loanNumber: dir } }, { valueDate: 'desc' }, { receiptNo: 'desc' }];
    case 'receipt':
      return [{ receiptNo: dir }];
    default:
      return [{ valueDate: dir }, { receivedAt: dir }, { receiptNo: dir }];
  }
}

function disbursementOrder(sort: ReportSort<DisbursementSort>): Prisma.LoanOrderByWithRelationInput[] {
  const dir = sort.dir;
  switch (sort.field) {
    case 'principal':
      return [{ principalAmount: dir }, { loanNumber: 'desc' }];
    case 'loan':
      return [{ loanNumber: dir }];
    case 'provider':
      return [{ provider: { name: dir } }, { loanNumber: 'desc' }];
    default:
      return [{ createdAt: dir }, { loanNumber: dir }];
  }
}

/** What a report reads of a loan: never the product or provider rows whole (a provider's logo runs to hundreds of KB). */
const LOAN_REPORT_SELECT = {
  id: true,
  loanNumber: true,
  status: true,
  providerId: true,
  disbursementAccount: true,
  disbursementDate: true,
  maturityDate: true,
  principalAmount: true,
  principalOutstanding: true,
  interestOutstanding: true,
  feeOutstanding: true,
  penaltyOutstanding: true,
  taxOutstanding: true,
  creditBalance: true,
  daysPastDue: true,
  interestAccrued: true,
  feeCharged: true,
  penaltyAccrued: true,
  principalPaid: true,
  writtenOff: true,
  accruedThrough: true,
  provider: { select: { name: true, nplThresholdDays: true } },
  product: { select: { name: true } },
  borrowerId: true,
  borrower: { select: { fullName: true, phoneNumber: true } },
} satisfies Prisma.LoanSelect;

@Injectable()
export class PrismaReportQueries implements ReportQueries {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  async providers(scope: ReportScope): Promise<ReportProvider[]> {
    const rows = await this.db.loanProvider.findMany({
      where: scope.providerId ? { id: scope.providerId } : {},
      orderBy: { displayOrder: 'asc' },
      select: { id: true, name: true, reservedFunds: true, nplThresholdDays: true },
    });
    return rows.map((p) => ({ ...p, reservedFunds: toCents(p.reservedFunds) }));
  }

  async activeLoans(scope: ReportScope): Promise<ActiveLoanRow[]> {
    const loans = await this.db.loan.findMany({
      where: { status: 'ACTIVE', ...scoped(scope) },
      select: {
        id: true,
        loanNumber: true,
        providerId: true,
        productId: true,
        borrowerId: true,
        disbursementAccount: true,
        daysPastDue: true,
        principalOutstanding: true,
        interestOutstanding: true,
        feeOutstanding: true,
        penaltyOutstanding: true,
        taxOutstanding: true,
        overduePrincipal: true,
        accruedThrough: true,
        provider: { select: { name: true } },
        borrower: { select: { fullName: true, phoneNumber: true } },
      },
    });
    return loans.map((l) => ({
      id: l.id,
      loanNumber: l.loanNumber,
      providerId: l.providerId,
      providerName: l.provider.name,
      productId: l.productId,
      borrowerId: l.borrowerId,
      borrowerName: l.borrower.fullName,
      borrowerPhone: l.borrower.phoneNumber,
      disbursementAccount: l.disbursementAccount,
      daysPastDue: l.daysPastDue,
      principal: toCents(l.principalOutstanding),
      interest: toCents(l.interestOutstanding),
      fee: toCents(l.feeOutstanding),
      penalty: toCents(l.penaltyOutstanding),
      tax: toCents(l.taxOutstanding),
      overduePrincipal: toCents(l.overduePrincipal),
      accruedThrough: dayOrNull(l.accruedThrough),
    }));
  }

  async accountBalances(scope: ReportScope, systemKeys: readonly string[]) {
    const rows = await this.db.ledgerAccount.findMany({
      where: { systemKey: { in: [...systemKeys] }, ...ofProvider(scope) },
      select: { providerId: true, systemKey: true, balance: true },
    });
    return rows.map((r) => ({ providerId: r.providerId, systemKey: r.systemKey ?? '', balance: toCents(r.balance) }));
  }

  async collectedByDay(from: Day, to: Day, scope: ReportScope): Promise<CollectedDay[]> {
    const groups = await this.db.repayment.groupBy({
      by: ['valueDate'],
      where: { status: 'POSTED', valueDate: period(from, to), ...loanScoped(scope) },
      _sum: {
        amount: true,
        principalPortion: true,
        interestPortion: true,
        feePortion: true,
        penaltyPortion: true,
        taxPortion: true,
        excessPortion: true,
      },
      _count: { _all: true },
    });
    return groups.map((g) => ({
      day: dayFromDate(g.valueDate),
      receipts: g._count._all,
      amount: toCents(g._sum.amount),
      principal: toCents(g._sum.principalPortion),
      interest: toCents(g._sum.interestPortion),
      fee: toCents(g._sum.feePortion),
      penalty: toCents(g._sum.penaltyPortion),
      tax: toCents(g._sum.taxPortion),
      excess: toCents(g._sum.excessPortion),
    }));
  }

  async collectedByChannel(from: Day, to: Day, scope: ReportScope) {
    const groups = await this.db.repayment.groupBy({
      by: ['channel'],
      where: { status: 'POSTED', valueDate: period(from, to), ...loanScoped(scope) },
      _sum: { amount: true },
      _count: { _all: true },
    });
    return Object.fromEntries(
      groups.map((g) => [g.channel, { receipts: g._count._all, amount: toCents(g._sum.amount) }]),
    );
  }

  async disbursedByDay(from: Day, to: Day, scope: ReportScope): Promise<DisbursedDay[]> {
    const groups = await this.db.loan.groupBy({
      by: ['disbursementDate'],
      where: { ...DISBURSED, disbursementDate: period(from, to), ...scoped(scope) },
      _sum: { principalAmount: true },
      _count: { _all: true },
    });
    return groups.flatMap((g) =>
      g.disbursementDate
        ? [{ day: dayFromDate(g.disbursementDate), amount: toCents(g._sum.principalAmount), loans: g._count._all }]
        : [],
    );
  }

  async borrowersDisbursed(range: { from: Day; to: Day } | null, scope: ReportScope): Promise<number> {
    return this.db.borrower.count({
      where: {
        loans: {
          some: {
            ...scoped(scope),
            ...DISBURSED,
            ...(range ? { disbursementDate: period(range.from, range.to) } : {}),
          },
        },
      },
    });
  }

  async earned(from: Day, to: Day, providerId: string) {
    const businessDate = period(from, to);
    const [sums, accounts, taxCharged] = await Promise.all([
      this.db.ledgerLine.groupBy({
        by: ['accountId'],
        where: { account: { providerId }, businessDate },
        _sum: { debit: true, credit: true },
      }),
      this.db.ledgerAccount.findMany({ where: { providerId }, select: { id: true, systemKey: true, type: true } }),
      this.db.ledgerLine.aggregate({
        where: {
          account: { providerId, systemKey: 'TAX_PAYABLE' },
          businessDate,
          journal: { type: { in: ['ACCRUAL', 'DISBURSEMENT'] } },
        },
        _sum: { credit: true },
      }),
    ]);
    const net = (key: string) => {
      const account = accounts.find((a) => a.systemKey === key);
      const sum = account ? sums.find((s) => s.accountId === account.id)?._sum : undefined;
      if (!account || !sum) return 0;
      const debit = toCents(sum.debit);
      const credit = toCents(sum.credit);
      return isDebitNormal(account.type) ? debit - credit : credit - debit;
    };
    return {
      interest: net('INTEREST_INCOME'),
      fee: net('FEE_INCOME'),
      penalty: net('PENALTY_INCOME'),
      writeOffs: net('WRITE_OFF_EXPENSE'),
      taxCharged: toCents(taxCharged._sum.credit),
    };
  }

  async loanReport(
    scope: ReportScope,
    filter: LoanReportFilter,
    sort: ReportSort<LoanSort>,
    page: ReportPaging,
  ): Promise<ReportPage<LoanReportRecord, LoanReportTotals>> {
    const providers = filter.standing ? await this.providers(scope) : [];
    const where: Prisma.LoanWhereInput = and<Prisma.LoanWhereInput>(
      DISBURSED,
      { disbursementDate: period(filter.from, filter.to) },
      scoped(scope),
      loanSearch(filter),
      filter.standing && standingWhere(filter.standing, providers),
    );
    const [loans, all, active] = await Promise.all([
      this.db.loan.findMany({
        where,
        select: LOAN_REPORT_SELECT,
        orderBy: loanOrder(sort),
        skip: page.skip,
        take: page.take,
      }),
      this.db.loan.aggregate({
        where,
        _count: { _all: true },
        _sum: { principalAmount: true, creditBalance: true },
      }),
      // A closed loan's stored balances are not counted, as its row shows none.
      this.db.loan.aggregate({
        where: and<Prisma.LoanWhereInput>(where, { status: 'ACTIVE' }),
        _sum: {
          principalOutstanding: true,
          interestOutstanding: true,
          feeOutstanding: true,
          penaltyOutstanding: true,
          taxOutstanding: true,
        },
      }),
    ]);
    return {
      total: all._count._all,
      totals: {
        loans: all._count._all,
        principalAmount: toCents(all._sum.principalAmount),
        principal: toCents(active._sum.principalOutstanding),
        interest: toCents(active._sum.interestOutstanding),
        fee: toCents(active._sum.feeOutstanding),
        penalty: toCents(active._sum.penaltyOutstanding),
        tax: toCents(active._sum.taxOutstanding),
        credit: toCents(all._sum.creditBalance),
      },
      rows: loans.map((l) => ({
        id: l.id,
        loanNumber: l.loanNumber,
        status: l.status,
        providerId: l.providerId,
        providerName: l.provider.name,
        nplThresholdDays: l.provider.nplThresholdDays,
        productName: l.product.name,
        borrowerId: l.borrowerId,
        borrowerName: l.borrower.fullName,
        borrowerPhone: l.borrower.phoneNumber,
        account: l.disbursementAccount,
        disbursementDay: dayOrNull(l.disbursementDate),
        maturityDay: dayOrNull(l.maturityDate),
        principalAmount: toCents(l.principalAmount),
        principal: toCents(l.principalOutstanding),
        interest: toCents(l.interestOutstanding),
        fee: toCents(l.feeOutstanding),
        penalty: toCents(l.penaltyOutstanding),
        tax: toCents(l.taxOutstanding),
        credit: toCents(l.creditBalance),
        daysPastDue: l.daysPastDue,
        interestAccrued: toCents(l.interestAccrued),
        feeCharged: toCents(l.feeCharged),
        penaltyAccrued: toCents(l.penaltyAccrued),
        principalPaid: toCents(l.principalPaid),
        writtenOff: toCents(l.writtenOff),
        accruedThroughDay: dayOrNull(l.accruedThrough),
      })),
    };
  }

  async repaymentReport(
    scope: ReportScope,
    filter: RepaymentReportFilter,
    sort: ReportSort<RepaymentSort>,
    page: ReportPaging,
  ): Promise<ReportPage<RepaymentReportRow, RepaymentReportTotals>> {
    const search: Prisma.RepaymentWhereInput | null = filter.q
      ? {
          OR: [
            { receiptNo: { contains: filter.q } },
            { externalReference: { contains: filter.q } },
            { loan: { loanNumber: { contains: filter.q } } },
            ...borrowerSearch(filter).map((borrower) => ({ loan: { borrower } })),
          ],
        }
      : null;
    const where: Prisma.RepaymentWhereInput = and<Prisma.RepaymentWhereInput>(
      { valueDate: period(filter.from, filter.to) },
      loanScoped(scope),
      filter.channel ? { channel: filter.channel } : null,
      filter.status ? { status: filter.status } : null,
      search,
    );
    const portions = {
      amount: true,
      principalPortion: true,
      interestPortion: true,
      feePortion: true,
      penaltyPortion: true,
      taxPortion: true,
      excessPortion: true,
    } as const;
    const [rows, total, posted, reversed] = await Promise.all([
      this.db.repayment.findMany({
        where,
        select: {
          id: true,
          receiptNo: true,
          valueDate: true,
          receivedAt: true,
          channel: true,
          paymentSource: true,
          externalReference: true,
          ...portions,
          status: true,
          reversedAt: true,
          reversalReason: true,
          paymentIntent: { select: { collectionAccountNo: true } },
          loan: {
            select: {
              id: true,
              loanNumber: true,
              status: true,
              maturityDate: true,
              disbursementAccount: true,
              borrowerId: true,
              provider: { select: { name: true, collectionAccountNo: true } },
              product: { select: { name: true } },
              borrower: { select: { fullName: true, phoneNumber: true } },
            },
          },
        },
        orderBy: repaymentOrder(sort),
        skip: page.skip,
        take: page.take,
      }),
      this.db.repayment.count({ where }),
      this.db.repayment.aggregate({
        where: and<Prisma.RepaymentWhereInput>(where, { status: 'POSTED' }),
        _count: { _all: true },
        _sum: portions,
      }),
      this.db.repayment.aggregate({
        where: and<Prisma.RepaymentWhereInput>(where, { status: 'REVERSED' }),
        _count: { _all: true },
        _sum: { amount: true },
      }),
    ]);
    return {
      total,
      totals: {
        receipts: posted._count._all,
        amount: toCents(posted._sum.amount),
        principal: toCents(posted._sum.principalPortion),
        interest: toCents(posted._sum.interestPortion),
        fee: toCents(posted._sum.feePortion),
        penalty: toCents(posted._sum.penaltyPortion),
        tax: toCents(posted._sum.taxPortion),
        excess: toCents(posted._sum.excessPortion),
        reversed: { receipts: reversed._count._all, amount: toCents(reversed._sum.amount) },
      },
      rows: rows.map((r) => ({
        id: r.id,
        receiptNo: r.receiptNo,
        valueDay: dayFromDate(r.valueDate),
        receivedAt: r.receivedAt,
        loanId: r.loan.id,
        loanNumber: r.loan.loanNumber,
        loanStatus: r.loan.status,
        maturityDay: dayOrNull(r.loan.maturityDate),
        provider: r.loan.provider.name,
        product: r.loan.product.name,
        borrowerId: r.loan.borrowerId,
        borrowerPhone: r.loan.borrower.phoneNumber,
        borrowerName: r.loan.borrower.fullName,
        account: r.loan.disbursementAccount,
        collectionAccount: r.paymentIntent?.collectionAccountNo ?? r.loan.provider.collectionAccountNo,
        channel: r.channel,
        source: r.paymentSource,
        externalReference: r.externalReference,
        amount: toCents(r.amount),
        principal: toCents(r.principalPortion),
        interest: toCents(r.interestPortion),
        fee: toCents(r.feePortion),
        penalty: toCents(r.penaltyPortion),
        tax: toCents(r.taxPortion),
        excess: toCents(r.excessPortion),
        status: r.status,
        reversedAt: r.reversedAt,
        reversalReason: r.reversalReason,
      })),
    };
  }

  async disbursementReport(
    scope: ReportScope,
    filter: DisbursementReportFilter,
    sort: ReportSort<DisbursementSort>,
    page: ReportPaging,
  ): Promise<ReportPage<DisbursementReportRow, DisbursementReportTotals>> {
    // A paid-out loan belongs to the day it was paid out; one that was not, to the day it was first asked for.
    const when: Prisma.LoanWhereInput = {
      OR: [
        { disbursementDate: period(filter.from, filter.to) },
        {
          disbursementDate: null,
          disbursements: { some: { attemptNo: 1, createdAt: instants(filter.from, filter.to) } },
        },
      ],
    };
    const base = and<Prisma.LoanWhereInput>(when, scoped(scope), loanSearch(filter));
    const where = and<Prisma.LoanWhereInput>(
      base,
      filter.outcome ? { status: { in: [...outcomeStatuses(filter.outcome)] } } : null,
    );
    const [loans, total, groups] = await Promise.all([
      this.db.loan.findMany({
        where,
        select: {
          id: true,
          loanNumber: true,
          status: true,
          disbursementAccount: true,
          disbursementDate: true,
          maturityDate: true,
          principalAmount: true,
          createdAt: true,
          borrowerId: true,
          provider: { select: { name: true, fundingAccountNo: true } },
          product: { select: { name: true } },
          borrower: { select: { fullName: true, phoneNumber: true } },
          disbursements: {
            select: {
              attemptNo: true,
              status: true,
              creditAccount: true,
              amount: true,
              cbsReference: true,
              httpStatus: true,
              errorMessage: true,
              returnReference: true,
              returnedAt: true,
              createdAt: true,
              completedAt: true,
            },
            orderBy: { attemptNo: 'asc' },
          },
        },
        orderBy: disbursementOrder(sort),
        skip: page.skip,
        take: page.take,
      }),
      this.db.loan.count({ where }),
      this.db.loan.groupBy({ by: ['status'], where, _count: { _all: true }, _sum: { principalAmount: true } }),
    ]);

    const byOutcome = Object.fromEntries(PAYOUT_OUTCOMES.map((o) => [o, { loans: 0, principal: 0 }])) as Record<
      PayoutOutcome,
      { loans: number; principal: number }
    >;
    for (const g of groups) {
      const cell = byOutcome[payoutOutcome(g.status)];
      cell.loans += g._count._all;
      cell.principal += toCents(g._sum.principalAmount);
    }
    const credited = await this.creditedFor(where);
    return {
      total,
      totals: {
        loans: total,
        principal: PAYOUT_OUTCOMES.reduce((sum, o) => sum + byOutcome[o].principal, 0),
        credited,
        byOutcome,
      },
      rows: loans.map((l) => {
        const attempts = l.disbursements;
        const last = attempts.at(-1);
        const succeeded = attempts.find((a) => a.status === 'SUCCEEDED');
        return {
          loanId: l.id,
          loanNumber: l.loanNumber,
          loanStatus: l.status,
          outcome: payoutOutcome(l.status),
          provider: l.provider.name,
          product: l.product.name,
          borrowerId: l.borrowerId,
          borrowerPhone: l.borrower.phoneNumber,
          borrowerName: l.borrower.fullName,
          debitAccount: l.provider.fundingAccountNo,
          creditAccount: last?.creditAccount ?? l.disbursementAccount,
          requestedAt: attempts[0]?.createdAt ?? l.createdAt,
          completedAt: last?.completedAt ?? null,
          disbursementDay: dayOrNull(l.disbursementDate),
          maturityDay: dayOrNull(l.maturityDate),
          attempts: attempts.length,
          status: last?.status ?? null,
          principal: toCents(l.principalAmount),
          credited: succeeded ? toCents(succeeded.amount) : 0,
          cbsReference: succeeded?.cbsReference ?? last?.cbsReference ?? null,
          httpStatus: last?.httpStatus ?? null,
          error: last?.errorMessage ?? null,
          returnReference: last?.returnReference ?? null,
          returnedAt: last?.returnedAt ?? null,
        };
      }),
    };
  }

  /** What core banking confirmed it credited for the loans (a returned payout counts nothing). */
  private async creditedFor(loans: Prisma.LoanWhereInput): Promise<number> {
    const sum = await this.db.disbursementAttempt.aggregate({
      where: { status: 'SUCCEEDED', loan: loans },
      _sum: { amount: true },
    });
    return toCents(sum._sum.amount);
  }

  async principalMovements(scope: ReportScope, to: Day): Promise<PrincipalMovement[]> {
    const accounts = await this.db.ledgerAccount.findMany({
      where: { systemKey: 'LOANS_RECEIVABLE', ...ofProvider(scope) },
      select: { id: true, providerId: true },
    });
    if (accounts.length === 0) return [];
    const providerOf = new Map(accounts.map((a) => [a.id, a.providerId]));
    const groups = await this.db.ledgerLine.groupBy({
      by: ['accountId', 'loanId', 'businessDate'],
      where: {
        accountId: { in: accounts.map((a) => a.id) },
        businessDate: { lte: dateFromDay(to) },
        ...(scope.branches ? { journal: { loan: recordsIn({ branches: scope.branches }) } } : {}),
      },
      _sum: { debit: true, credit: true },
    });
    return groups.map((g) => ({
      providerId: providerOf.get(g.accountId) ?? '',
      loanId: g.loanId,
      day: dayFromDate(g.businessDate),
      amount: toCents(g._sum.debit) - toCents(g._sum.credit),
    }));
  }

  async firstDisbursementDay(scope: ReportScope): Promise<Day | null> {
    const first = await this.db.loan.aggregate({
      where: { ...DISBURSED, ...scoped(scope) },
      _min: { disbursementDate: true },
    });
    return dayOrNull(first._min.disbursementDate);
  }

  async regulatoryLoans(
    from: Day,
    to: Day,
    scope: ReportScope,
    search: { q: string | null; phone: string | null },
    page: { skip?: number; take?: number },
  ): Promise<{ loans: RegulatoryLoan[]; total: number }> {
    const where = and<Prisma.LoanWhereInput>(
      DISBURSED,
      { disbursementDate: period(from, to) },
      scoped(scope),
      loanSearch(search),
    );
    const [loans, total] = await Promise.all([
      this.db.loan.findMany({
        where,
        select: {
          id: true,
          loanNumber: true,
          status: true,
          providerId: true,
          borrowerId: true,
          terms: true,
          disbursementAccount: true,
          disbursementDate: true,
          maturityDate: true,
          principalAmount: true,
          principalOutstanding: true,
          interestOutstanding: true,
          feeOutstanding: true,
          penaltyOutstanding: true,
          taxOutstanding: true,
          daysPastDue: true,
          score: true,
          closedAt: true,
          provider: { select: { name: true } },
          product: { select: { name: true } },
          application: { select: { requestedAmount: true } },
          borrower: { select: { fullName: true, phoneNumber: true, coreBanking: { select: { values: true } } } },
        },
        orderBy: [{ disbursementDate: 'desc' }, { loanNumber: 'desc' }],
        skip: page.skip,
        take: page.take ?? 50_000,
      }),
      this.db.loan.count({ where }),
    ]);
    return {
      total,
      loans: loans.map((l) => ({
        id: l.id,
        loanNumber: l.loanNumber,
        status: l.status,
        providerId: l.providerId,
        providerName: l.provider.name,
        productName: l.product.name,
        borrowerId: l.borrowerId,
        borrowerName: l.borrower.fullName,
        borrowerPhone: l.borrower.phoneNumber,
        terms: l.terms,
        disbursementAccount: l.disbursementAccount,
        disbursementDay: dayOrNull(l.disbursementDate),
        maturityDay: dayOrNull(l.maturityDate),
        closedDay: dayOrNull(l.closedAt),
        requestedAmount: toCents(l.application.requestedAmount),
        principalAmount: toCents(l.principalAmount),
        principal: toCents(l.principalOutstanding),
        interest: toCents(l.interestOutstanding),
        fee: toCents(l.feeOutstanding),
        penalty: toCents(l.penaltyOutstanding),
        tax: toCents(l.taxOutstanding),
        daysPastDue: l.daysPastDue,
        score: l.score,
        profileValues: l.borrower.coreBanking?.values ?? null,
      })),
    };
  }

  registerDocumentTypes() {
    return this.db.documentType.findMany({
      where: { scope: 'GLOBAL', kind: 'TEXT', status: 'ACTIVE', deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true },
    });
  }

  async approvedTextDocuments(borrowerIds: readonly string[], documentTypeIds: readonly string[]) {
    if (borrowerIds.length === 0 || documentTypeIds.length === 0) return [];
    const out: Array<{ borrowerId: string; documentTypeId: string; value: string }> = [];
    for (const ids of chunks(borrowerIds)) {
      const docs = await this.db.borrowerDocument.findMany({
        where: { borrowerId: { in: ids }, documentTypeId: { in: [...documentTypeIds] }, status: 'APPROVED' },
        select: { borrowerId: true, documentTypeId: true, value: true },
      });
      for (const d of docs) if (d.value) out.push({ borrowerId: d.borrowerId, documentTypeId: d.documentTypeId, value: d.value });
    }
    return out;
  }

  async disbursedHistory(borrowerIds: readonly string[]) {
    const out: Array<{ id: string; borrowerId: string; providerId: string }> = [];
    for (const ids of chunks(borrowerIds)) {
      out.push(
        ...(await this.db.loan.findMany({
          where: { borrowerId: { in: ids }, ...DISBURSED },
          select: { id: true, borrowerId: true, providerId: true },
          orderBy: [{ disbursementDate: 'asc' }, { createdAt: 'asc' }],
        })),
      );
    }
    return out;
  }

  async products(scope: ReportScope) {
    const rows = await this.db.loanProduct.findMany({
      where: { deletedAt: null, ...ofProvider(scope) },
      select: { id: true, name: true, status: true, provider: { select: { name: true } } },
      orderBy: [{ provider: { displayOrder: 'asc' } }, { name: 'asc' }],
    });
    return rows.map((p) => ({ id: p.id, name: p.name, status: p.status, providerName: p.provider.name }));
  }

  async disbursedGroups(scope: ReportScope) {
    const groups = await this.db.loan.groupBy({
      by: ['productId', 'status'],
      where: { ...scoped(scope), ...DISBURSED },
      _count: { _all: true },
      _sum: { principalAmount: true },
    });
    return groups.map((g) => ({
      productId: g.productId,
      status: g.status,
      loans: g._count._all,
      amount: toCents(g._sum.principalAmount),
    }));
  }

  async loanStatusCounts(scope: ReportScope) {
    const groups = await this.db.loan.groupBy({ by: ['status'], where: scoped(scope), _count: { _all: true } });
    return new Map(groups.map((g) => [g.status, g._count._all]));
  }

  async dashboardCounts(
    scope: ReportScope,
    documentReviewer: string | null,
    documentsSentBefore: Date | null,
  ): Promise<DashboardCounts> {
    const pending = { status: 'PENDING', providerId: documentReviewer, borrower: borrowersIn(scope) };
    const [submitted, unknown, unconfirmed, queued, documents, overdue, lent, served, ledger] = await Promise.all([
      this.db.loanApplication.count({ where: { status: 'SUBMITTED', ...scoped(scope) } }),
      this.db.disbursementAttempt.count({ where: { status: 'UNKNOWN', ...loanScoped(scope) } }),
      this.db.disbursementAttempt.count({ where: { status: 'UNCONFIRMED', ...loanScoped(scope) } }),
      this.db.disbursementAttempt.count({
        where: { status: 'PENDING', loan: { status: 'PENDING_DISBURSEMENT', ...scoped(scope) } },
      }),
      this.db.borrowerDocument.count({ where: pending }),
      documentsSentBefore
        ? this.db.borrowerDocument.count({ where: { ...pending, submittedAt: { lt: documentsSentBefore } } })
        : Promise.resolve(0),
      this.db.loan.aggregate({
        where: { ...scoped(scope), ...DISBURSED },
        _sum: { principalAmount: true },
        _count: { _all: true },
      }),
      this.borrowersDisbursed(null, scope),
      this.db.ledgerLine.aggregate({
        where: { account: ofProvider(scope) },
        _sum: { debit: true, credit: true },
      }),
    ]);
    return {
      submittedApplications: submitted,
      unknownDisbursements: unknown,
      unconfirmedDisbursements: unconfirmed,
      queuedDisbursements: queued,
      pendingDocuments: documents,
      overdueDocuments: overdue,
      lentToDate: { amount: toCents(lent._sum.principalAmount), loans: lent._count._all },
      borrowersServed: served,
      ledgerBalanced: toCents(ledger._sum.debit) === toCents(ledger._sum.credit),
    };
  }
}
