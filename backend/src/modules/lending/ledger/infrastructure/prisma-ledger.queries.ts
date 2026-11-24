import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { dateFromDay, dayFromDate, type Day } from '#modules/lending/domain/business-date.js';
import { toCents } from '#modules/lending/domain/money.js';
import type {
  AccountRow,
  AccountSums,
  JournalRow,
  LedgerLineRow,
  LedgerQueries,
  LoanSubledger,
} from '../application/ports/ledger-queries.port.js';

@Injectable()
export class PrismaLedgerQueries implements LedgerQueries {
  constructor(private readonly prisma: PrismaService) {}

  providers(onlyId?: string | null) {
    return this.prisma.db.loanProvider.findMany({
      where: onlyId ? { id: onlyId } : {},
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    });
  }

  async accounts(providerId: string): Promise<AccountRow[]> {
    const rows = await this.prisma.db.ledgerAccount.findMany({
      where: { providerId },
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true, type: true, systemKey: true, balance: true, isActive: true },
    });
    return rows.map((r) => ({ ...r, balance: toCents(r.balance) }));
  }

  async accountSums(providerId: string, asOfDay?: Day): Promise<AccountSums[]> {
    const [accounts, sums] = await Promise.all([
      this.prisma.db.ledgerAccount.findMany({
        where: { providerId },
        orderBy: { code: 'asc' },
        select: { id: true, code: true, name: true, type: true, systemKey: true, balance: true },
      }),
      this.prisma.db.ledgerLine.groupBy({
        by: ['accountId'],
        where: {
          account: { providerId },
          ...(asOfDay !== undefined ? { businessDate: { lte: dateFromDay(asOfDay) } } : {}),
        },
        _sum: { debit: true, credit: true },
      }),
    ]);
    const byAccount = new Map(sums.map((s) => [s.accountId, s._sum]));
    return accounts.map((a) => {
      const sum = byAccount.get(a.id);
      return {
        ...a,
        balance: toCents(a.balance),
        debit: toCents(sum?.debit),
        credit: toCents(sum?.credit),
      };
    });
  }

  async loanSubledger(providerId: string): Promise<LoanSubledger> {
    const loans = await this.prisma.db.loan.aggregate({
      where: { providerId, status: { in: ['ACTIVE', 'PAID_OFF', 'WRITTEN_OFF'] } },
      _sum: {
        principalOutstanding: true,
        interestOutstanding: true,
        feeOutstanding: true,
        penaltyOutstanding: true,
        taxOutstanding: true,
        creditBalance: true,
      },
    });
    return {
      principal: toCents(loans._sum.principalOutstanding),
      interest: toCents(loans._sum.interestOutstanding),
      fee: toCents(loans._sum.feeOutstanding),
      penalty: toCents(loans._sum.penaltyOutstanding),
      tax: toCents(loans._sum.taxOutstanding),
      credit: toCents(loans._sum.creditBalance),
    };
  }

  async journals(query: {
    providerId: string;
    from: Day;
    to: Day;
    type?: string;
    page: number;
    pageSize: number;
  }): Promise<{ rows: JournalRow[]; total: number }> {
    const where = {
      providerId: query.providerId,
      businessDate: { gte: dateFromDay(query.from), lte: dateFromDay(query.to) },
      ...(query.type ? { type: query.type } : {}),
    };
    const [journals, total] = await Promise.all([
      this.prisma.db.journalEntry.findMany({
        where,
        include: {
          lines: { include: { account: { select: { code: true, name: true } } } },
          loan: { select: { id: true, loanNumber: true } },
        },
        orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.db.journalEntry.count({ where }),
    ]);
    return {
      total,
      rows: journals.map((j) => ({
        id: j.id,
        journalNo: j.journalNo,
        businessDay: dayFromDate(j.businessDate),
        type: j.type,
        description: j.description,
        total: toCents(j.totalAmount),
        createdAt: j.createdAt,
        loan: j.loan,
        reversalOfId: j.reversalOfId,
        lines: j.lines.map((l) => ({
          code: l.account.code,
          name: l.account.name,
          debit: toCents(l.debit),
          credit: toCents(l.credit),
          memo: l.memo,
        })),
      })),
    };
  }

  async account(accountId: string) {
    const row = await this.prisma.db.ledgerAccount.findUnique({
      where: { id: accountId },
      include: { provider: { select: { name: true } } },
    });
    return row
      ? {
          id: row.id,
          providerId: row.providerId,
          providerName: row.provider.name,
          code: row.code,
          name: row.name,
          type: row.type,
        }
      : null;
  }

  async sumsBefore(accountId: string, day: Day) {
    const sums = await this.prisma.db.ledgerLine.aggregate({
      where: { accountId, businessDate: { lt: dateFromDay(day) } },
      _sum: { debit: true, credit: true },
    });
    return { debit: toCents(sums._sum.debit), credit: toCents(sums._sum.credit) };
  }

  async lines(accountId: string, from: Day, to: Day, limit: number): Promise<LedgerLineRow[]> {
    const rows = await this.prisma.db.ledgerLine.findMany({
      where: { accountId, businessDate: { gte: dateFromDay(from), lte: dateFromDay(to) } },
      include: { journal: { select: { journalNo: true, type: true, description: true } } },
      orderBy: [{ businessDate: 'asc' }, { journal: { createdAt: 'asc' } }],
      take: limit,
    });
    return rows.map((line) => ({
      businessDay: dayFromDate(line.businessDate),
      journalNo: line.journal.journalNo,
      type: line.journal.type,
      description: line.journal.description,
      memo: line.memo,
      debit: toCents(line.debit),
      credit: toCents(line.credit),
    }));
  }
}
