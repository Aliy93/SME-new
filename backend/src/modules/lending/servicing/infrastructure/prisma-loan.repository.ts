import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { dateFromDay, dayFromDate, type Day } from '#modules/lending/domain/business-date.js';
import type { LoanState } from '#modules/lending/domain/engine.js';
import { centsToDecimal, toCents, type Cents } from '#modules/lending/domain/money.js';
import type { LoanRepository, NewLoan } from '../application/ports/loan.repository.js';
import { balancesOf, type LoanRecord, type LoanStateExtras } from '../domain/loan.js';

const INCLUDE = { installments: { orderBy: { number: 'asc' } } } satisfies Prisma.LoanInclude;
const FIND_MANY_CHUNK = 500;
type LoanRow = Prisma.LoanGetPayload<{ include: typeof INCLUDE }>;

const day = (d: Date | null) => (d ? dayFromDate(d) : null);

export function toLoanRecord(r: LoanRow): LoanRecord {
  return {
    id: r.id,
    loanNumber: r.loanNumber,
    applicationId: r.applicationId,
    borrowerId: r.borrowerId,
    providerId: r.providerId,
    productId: r.productId,
    status: r.status,
    principalAmount: toCents(r.principalAmount),
    terms: r.terms,
    disbursementAccount: r.disbursementAccount,
    disbursementDay: day(r.disbursementDate),
    maturityDay: day(r.maturityDate),
    accruedThrough: day(r.accruedThrough),
    principalOutstanding: toCents(r.principalOutstanding),
    interestOutstanding: toCents(r.interestOutstanding),
    feeOutstanding: toCents(r.feeOutstanding),
    penaltyOutstanding: toCents(r.penaltyOutstanding),
    taxOutstanding: toCents(r.taxOutstanding),
    creditBalance: toCents(r.creditBalance),
    interestAccrued: toCents(r.interestAccrued),
    feeCharged: toCents(r.feeCharged),
    penaltyAccrued: toCents(r.penaltyAccrued),
    taxAccrued: toCents(r.taxAccrued),
    principalPaid: toCents(r.principalPaid),
    interestPaid: toCents(r.interestPaid),
    feePaid: toCents(r.feePaid),
    penaltyPaid: toCents(r.penaltyPaid),
    taxPaid: toCents(r.taxPaid),
    writtenOff: toCents(r.writtenOff),
    overduePrincipal: toCents(r.overduePrincipal),
    daysPastDue: r.daysPastDue,
    maxDaysPastDue: r.maxDaysPastDue,
    score: r.score,
    repaymentBehavior: r.repaymentBehavior,
    closedAt: r.closedAt,
    createdAt: r.createdAt,
    installments: r.installments.map((i) => ({
      id: i.id,
      number: i.number,
      dueDay: dayFromDate(i.dueDate),
      principalDue: toCents(i.principalDue),
      principalPaid: toCents(i.principalPaid),
      penaltyAccrued: toCents(i.penaltyAccrued),
      penaltyPaid: toCents(i.penaltyPaid),
      settledAt: i.settledAt,
    })),
  };
}

@Injectable()
export class PrismaLoanRepository implements LoanRepository {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  async find(id: string): Promise<LoanRecord | null> {
    const row = await this.db.loan.findUnique({ where: { id }, include: INCLUDE });
    return row ? toLoanRecord(row) : null;
  }

  async findMany(ids: readonly string[]): Promise<LoanRecord[]> {
    const unique = [...new Set(ids)];
    const out: LoanRecord[] = [];
    // SQL Server takes at most 2,100 parameters per statement: stay well under.
    for (let i = 0; i < unique.length; i += FIND_MANY_CHUNK) {
      const rows = await this.db.loan.findMany({
        where: { id: { in: unique.slice(i, i + FIND_MANY_CHUNK) } },
        include: INCLUDE,
      });
      out.push(...rows.map(toLoanRecord));
    }
    return out;
  }

  async createPending(loan: NewLoan): Promise<LoanRecord> {
    const row = await this.db.loan.create({
      data: {
        loanNumber: loan.loanNumber,
        applicationId: loan.applicationId,
        borrowerId: loan.borrowerId,
        providerId: loan.providerId,
        productId: loan.productId,
        status: 'PENDING_DISBURSEMENT',
        principalAmount: centsToDecimal(loan.principal),
        terms: loan.terms,
        disbursementAccount: loan.disbursementAccount,
        score: loan.score,
      },
      include: INCLUDE,
    });
    return toLoanRecord(row);
  }

  async createInstallments(
    loanId: string,
    installments: ReadonlyArray<{ number: number; dueDay: Day; principalDue: Cents }>,
  ): Promise<void> {
    await this.db.loanInstallment.createMany({
      data: installments.map((i) => ({
        loanId,
        number: i.number,
        dueDate: dateFromDay(i.dueDay),
        principalDue: centsToDecimal(i.principalDue),
      })),
    });
  }

  async saveState(loan: LoanRecord, before: LoanState | null, after: LoanState, extras: LoanStateExtras = {}) {
    const b = balancesOf(after);
    await this.db.loan.update({
      where: { id: loan.id },
      data: {
        status: b.status,
        accruedThrough: dateFromDay(b.accruedThrough),
        principalOutstanding: centsToDecimal(b.principalOutstanding),
        interestOutstanding: centsToDecimal(b.interestOutstanding),
        feeOutstanding: centsToDecimal(b.feeOutstanding),
        penaltyOutstanding: centsToDecimal(b.penaltyOutstanding),
        taxOutstanding: centsToDecimal(b.taxOutstanding),
        creditBalance: centsToDecimal(b.creditBalance),
        interestAccrued: centsToDecimal(b.interestAccrued),
        feeCharged: centsToDecimal(b.feeCharged),
        penaltyAccrued: centsToDecimal(b.penaltyAccrued),
        taxAccrued: centsToDecimal(b.taxAccrued),
        principalPaid: centsToDecimal(b.principalPaid),
        interestPaid: centsToDecimal(b.interestPaid),
        feePaid: centsToDecimal(b.feePaid),
        penaltyPaid: centsToDecimal(b.penaltyPaid),
        taxPaid: centsToDecimal(b.taxPaid),
        writtenOff: centsToDecimal(b.writtenOff),
        overduePrincipal: centsToDecimal(b.overduePrincipal),
        daysPastDue: b.daysPastDue,
        maxDaysPastDue: b.maxDaysPastDue,
        ...(extras.disbursementDay !== undefined ? { disbursementDate: dateFromDay(extras.disbursementDay) } : {}),
        ...(extras.maturityDay !== undefined ? { maturityDate: dateFromDay(extras.maturityDay) } : {}),
        ...(extras.closedAt !== undefined ? { closedAt: extras.closedAt } : {}),
        ...(extras.repaymentBehavior !== undefined ? { repaymentBehavior: extras.repaymentBehavior } : {}),
      },
    });

    // The installment rows: re-read when this write created them (disbursement).
    const rows = loan.installments.length
      ? loan.installments
      : (await this.find(loan.id))?.installments ?? [];
    const previous = new Map((before?.installments ?? []).map((i) => [i.number, i]));
    const byNumber = new Map(rows.map((i) => [i.number, i]));
    for (const installment of after.installments) {
      const old = previous.get(installment.number);
      const changed =
        !old ||
        old.principalPaid !== installment.principalPaid ||
        old.penaltyAccrued !== installment.penaltyAccrued ||
        old.penaltyPaid !== installment.penaltyPaid;
      if (!changed) continue;
      const row = byNumber.get(installment.number);
      if (!row) throw new Error(`Installment ${installment.number} is missing for loan ${loan.loanNumber}.`);
      const settled =
        installment.principalPaid >= installment.principalDue &&
        installment.penaltyPaid >= installment.penaltyAccrued;
      await this.db.loanInstallment.update({
        where: { id: row.id },
        data: {
          principalPaid: centsToDecimal(installment.principalPaid),
          penaltyAccrued: centsToDecimal(installment.penaltyAccrued),
          penaltyPaid: centsToDecimal(installment.penaltyPaid),
          settledAt: settled ? (row.settledAt ?? new Date()) : null,
        },
      });
    }
  }

  async setStatus(loanId: string, status: string, closedAt?: Date | null): Promise<void> {
    await this.db.loan.update({
      where: { id: loanId },
      data: { status, ...(closedAt !== undefined ? { closedAt } : {}) },
    });
  }

  async adjustCredit(loanId: string, amount: Cents): Promise<void> {
    await this.db.loan.update({
      where: { id: loanId },
      data: { creditBalance: { increment: centsToDecimal(amount) } },
    });
  }

  async adjustReservedFunds(providerId: string, amount: Cents): Promise<void> {
    await this.db.loanProvider.update({
      where: { id: providerId },
      data: { reservedFunds: { increment: centsToDecimal(amount) } },
    });
  }

  async dueForAccrual(toDay: Day, afterId: string | null, take: number): Promise<string[]> {
    const rows = await this.db.loan.findMany({
      where: {
        status: 'ACTIVE',
        accruedThrough: { lt: dateFromDay(toDay) },
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take,
    });
    return rows.map((r) => r.id);
  }

  async payoutUnconfirmed(loanId: string): Promise<boolean> {
    const attempt = await this.db.disbursementAttempt.findFirst({
      where: { loanId, status: 'UNCONFIRMED' },
      select: { id: true },
    });
    return attempt !== null;
  }

  refreshNplFlags(borrowerId?: string): Promise<number> {
    const filter = borrowerId ? 'WHERE b.[id] = @P1 AND' : 'WHERE';
    const sql = `
      UPDATE b SET
        b.[isNpl] = x.[npl],
        b.[nplSince] = CASE
          WHEN x.[npl] = 1 AND b.[isNpl] = 0 THEN SYSUTCDATETIME()
          WHEN x.[npl] = 0 THEN NULL
          ELSE b.[nplSince] END
      FROM [dbo].[Borrower] b
      CROSS APPLY (
        SELECT CASE WHEN EXISTS (
          SELECT 1 FROM [dbo].[Loan] l
          JOIN [dbo].[LoanProvider] p ON p.[id] = l.[providerId]
          WHERE l.[borrowerId] = b.[id] AND l.[status] = 'ACTIVE' AND l.[daysPastDue] >= p.[nplThresholdDays]
        ) THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END AS [npl]
      ) x
      ${filter} b.[isNpl] <> x.[npl]`;
    return borrowerId ? this.db.$executeRawUnsafe(sql, borrowerId) : this.db.$executeRawUnsafe(sql);
  }
}
