import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type { SystemAccountKey } from '#modules/lending/domain/accounting/chart.js';
import { dateFromDay } from '#modules/lending/domain/business-date.js';
import { centsToDecimal, toCents, type Cents } from '#modules/lending/domain/money.js';
import type { AccountType } from '#modules/lending/domain/types.js';
import type {
  LedgerAccountRef,
  LedgerRepository,
  NewJournal,
  NewLedgerLine,
} from '../application/ports/ledger.repository.js';

@Injectable()
export class PrismaLedgerRepository implements LedgerRepository {
  constructor(private readonly prisma: PrismaService) {}

  async provisionChart(
    providerId: string,
    accounts: ReadonlyArray<{ key: string; code: string; name: string; type: AccountType }>,
  ): Promise<number> {
    const existing = await this.prisma.db.ledgerAccount.findMany({
      where: { providerId },
      select: { systemKey: true },
    });
    const have = new Set(existing.map((a) => a.systemKey));
    const missing = accounts.filter((a) => !have.has(a.key));
    if (missing.length === 0) return 0;
    await this.prisma.db.ledgerAccount.createMany({
      data: missing.map((a) => ({
        providerId,
        code: a.code,
        name: a.name,
        type: a.type,
        systemKey: a.key,
      })),
    });
    return missing.length;
  }

  async journalByKey(idempotencyKey: string) {
    const row = await this.prisma.db.journalEntry.findUnique({
      where: { idempotencyKey },
      select: { id: true, journalNo: true, providerId: true, totalAmount: true },
    });
    return row
      ? { id: row.id, journalNo: row.journalNo, providerId: row.providerId, total: toCents(row.totalAmount) }
      : null;
  }

  accounts(providerId: string, keys: readonly string[]): Promise<LedgerAccountRef[]> {
    return this.prisma.db.ledgerAccount.findMany({
      where: { providerId, systemKey: { in: [...keys] } },
      select: { id: true, systemKey: true, type: true, isActive: true },
    });
  }

  async insertJournal(journal: NewJournal, lines: readonly NewLedgerLine[]): Promise<string> {
    const businessDate = dateFromDay(journal.businessDay);
    const created = await this.prisma.db.journalEntry.create({
      data: {
        journalNo: journal.journalNo,
        providerId: journal.providerId,
        loanId: journal.loanId,
        businessDate,
        type: journal.type,
        description: journal.description.slice(0, 500),
        idempotencyKey: journal.idempotencyKey,
        totalAmount: centsToDecimal(journal.total),
        reversalOfId: journal.reversalOfId,
        createdById: journal.createdById,
      },
      select: { id: true },
    });
    await this.prisma.db.ledgerLine.createMany({
      data: lines.map((line) => ({
        journalId: created.id,
        accountId: line.accountId,
        debit: centsToDecimal(line.debit),
        credit: centsToDecimal(line.credit),
        businessDate,
        loanId: journal.loanId,
        memo: line.memo?.slice(0, 200),
      })),
    });
    return created.id;
  }

  async moveBalance(accountId: string, amount: Cents): Promise<void> {
    await this.prisma.db.ledgerAccount.update({
      where: { id: accountId },
      data: { balance: { increment: centsToDecimal(amount) } },
    });
  }

  async journalForReversal(journalId: string) {
    const original = await this.prisma.db.journalEntry.findUnique({
      where: { id: journalId },
      include: { lines: { include: { account: { select: { systemKey: true } } } } },
    });
    if (!original) return null;
    return {
      providerId: original.providerId,
      loanId: original.loanId,
      lines: original.lines.map((line) => ({
        account: line.account.systemKey as SystemAccountKey,
        debit: toCents(line.debit),
        credit: toCents(line.credit),
        memo: line.memo,
      })),
    };
  }

  async loanNet(loanId: string) {
    const lines = await this.prisma.db.ledgerLine.findMany({
      where: { loanId },
      select: { debit: true, credit: true, account: { select: { systemKey: true } } },
    });
    const net = new Map<SystemAccountKey, Cents>();
    for (const line of lines) {
      const key = line.account.systemKey as SystemAccountKey;
      net.set(key, (net.get(key) ?? 0) + toCents(line.debit) - toCents(line.credit));
    }
    return [...net]
      .filter(([, amount]) => amount !== 0)
      .map(([account, amount]) => ({ account, debit: Math.max(0, amount), credit: Math.max(0, -amount) }));
  }

  async balanceOf(providerId: string, key: SystemAccountKey): Promise<Cents> {
    const row = await this.prisma.db.ledgerAccount.findUnique({
      where: { providerId_systemKey: { providerId, systemKey: key } },
      select: { balance: true },
    });
    return toCents(row?.balance);
  }

  async reservedFunds(providerId: string): Promise<Cents> {
    const row = await this.prisma.db.loanProvider.findUnique({
      where: { id: providerId },
      select: { reservedFunds: true },
    });
    return toCents(row?.reservedFunds);
  }
}
