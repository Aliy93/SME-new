import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { isDebitNormal } from '#modules/lending/domain/accounting/chart.js';
import { dateFromDay, dayFromDate, type Day } from '#modules/lending/domain/business-date.js';
import { toCents } from '#modules/lending/domain/money.js';
import { borrowersIn, recordsIn } from '#modules/lending/kernel/infrastructure/staff-scope.where.js';
import type {
  ActiveLoanRow,
  CollectedDay,
  DisbursedDay,
  RegulatoryLoan,
  ReportProvider,
} from '../domain/report-figures.js';
import type {
  DashboardCounts,
  DisbursementReportRow,
  LoanBookRow,
  ReportScope,
  ReceiptReportRow,
  ReportQueries,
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
const dayOrNull = (d: Date | null) => (d ? dayFromDate(d) : null);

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

  async disbursementAttempts(from: Day, to: Day, scope: ReportScope): Promise<DisbursementReportRow[]> {
    const attempts = await this.db.disbursementAttempt.findMany({
      where: { createdAt: { gte: dateFromDay(from), lt: dateFromDay(to + 1) }, ...loanScoped(scope) },
      include: {
        loan: {
          select: {
            loanNumber: true,
            status: true,
            provider: { select: { name: true } },
            product: { select: { name: true } },
            borrower: { select: { phoneNumber: true, fullName: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 20_000,
    });
    return attempts.map((a) => ({
      id: a.id,
      loanId: a.loanId,
      requestedAt: a.createdAt,
      completedAt: a.completedAt,
      loanNumber: a.loan.loanNumber,
      provider: a.loan.provider.name,
      product: a.loan.product.name,
      borrowerPhone: a.loan.borrower.phoneNumber,
      borrowerName: a.loan.borrower.fullName,
      account: a.creditAccount,
      amount: toCents(a.amount),
      status: a.status,
      loanStatus: a.loan.status,
      cbsReference: a.cbsReference,
      httpStatus: a.httpStatus,
      error: a.errorMessage,
    }));
  }

  async receipts(from: Day, to: Day, scope: ReportScope): Promise<ReceiptReportRow[]> {
    const rows = await this.db.repayment.findMany({
      where: { valueDate: period(from, to), ...loanScoped(scope) },
      include: {
        loan: {
          select: {
            loanNumber: true,
            provider: { select: { name: true } },
            borrower: { select: { phoneNumber: true, fullName: true } },
          },
        },
      },
      orderBy: [{ valueDate: 'asc' }, { receivedAt: 'asc' }],
      take: 50_000,
    });
    return rows.map((r) => ({
      receiptNo: r.receiptNo,
      valueDay: dayFromDate(r.valueDate),
      receivedAt: r.receivedAt,
      loanNumber: r.loan.loanNumber,
      provider: r.loan.provider.name,
      borrowerPhone: r.loan.borrower.phoneNumber,
      borrowerName: r.loan.borrower.fullName,
      channel: r.channel,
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
    }));
  }

  async regulatoryLoans(
    from: Day,
    to: Day,
    scope: ReportScope,
    search: { q: string | null; phone: string | null },
    page: { skip?: number; take?: number },
  ): Promise<{ loans: RegulatoryLoan[]; total: number }> {
    const where: Prisma.LoanWhereInput = { ...DISBURSED, disbursementDate: period(from, to), ...scoped(scope) };
    if (search.q) {
      where.OR = [
        { loanNumber: { contains: search.q } },
        { disbursementAccount: { contains: search.q } },
        { borrower: { phoneNumber: { contains: search.phone || search.q } } },
        { borrower: { fullName: { contains: search.q } } },
      ];
    }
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

  async loanBook(scope: ReportScope): Promise<LoanBookRow[]> {
    const loans = await this.db.loan.findMany({
      where: scoped(scope),
      include: {
        provider: { select: { name: true } },
        product: { select: { name: true } },
        borrower: { select: { phoneNumber: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50_000,
    });
    return loans.map((l) => ({
      loanNumber: l.loanNumber,
      status: l.status,
      provider: l.provider.name,
      product: l.product.name,
      borrowerPhone: l.borrower.phoneNumber,
      borrowerName: l.borrower.fullName,
      principalAmount: toCents(l.principalAmount),
      disbursementDay: dayOrNull(l.disbursementDate),
      maturityDay: dayOrNull(l.maturityDate),
      principal: toCents(l.principalOutstanding),
      interest: toCents(l.interestOutstanding),
      fee: toCents(l.feeOutstanding),
      penalty: toCents(l.penaltyOutstanding),
      tax: toCents(l.taxOutstanding),
      credit: toCents(l.creditBalance),
      daysPastDue: l.daysPastDue,
      interestAccrued: toCents(l.interestAccrued),
      principalPaid: toCents(l.principalPaid),
      writtenOff: toCents(l.writtenOff),
      accruedThroughDay: dayOrNull(l.accruedThrough),
    }));
  }

  async dashboardCounts(scope: ReportScope, documentReviewer: string | null): Promise<DashboardCounts> {
    const [submitted, unknown, queued, documents, lent, served, ledger] = await Promise.all([
      this.db.loanApplication.count({ where: { status: 'SUBMITTED', ...scoped(scope) } }),
      this.db.disbursementAttempt.count({ where: { status: 'UNKNOWN', ...loanScoped(scope) } }),
      this.db.disbursementAttempt.count({
        where: { status: 'PENDING', loan: { status: 'PENDING_DISBURSEMENT', ...scoped(scope) } },
      }),
      this.db.borrowerDocument.count({
        where: { status: 'PENDING', providerId: documentReviewer, borrower: borrowersIn(scope) },
      }),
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
      queuedDisbursements: queued,
      pendingDocuments: documents,
      lentToDate: { amount: toCents(lent._sum.principalAmount), loans: lent._count._all },
      borrowersServed: served,
      ledgerBalanced: toCents(ledger._sum.debit) === toCents(ledger._sum.credit),
    };
  }
}
