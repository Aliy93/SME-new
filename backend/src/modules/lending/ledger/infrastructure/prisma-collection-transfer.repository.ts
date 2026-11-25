import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type { CollectionComponent } from '#modules/lending/domain/accounting/collections.js';
import { dateFromDay, dayFromDate } from '#modules/lending/domain/business-date.js';
import { centsToDecimal, toCents, type Cents } from '#modules/lending/domain/money.js';
import type {
  CollectionTransferRecord,
  CollectionTransferRepository,
  NewCollectionTransfer,
  TransferFilter,
} from '../application/ports/collection-transfer.repository.js';

const INCLUDE = {
  provider: { select: { name: true } },
  journal: { select: { journalNo: true } },
} as const;
type Row = Prisma.CollectionTransferGetPayload<{ include: typeof INCLUDE }>;

const toRecord = (r: Row): CollectionTransferRecord => ({
  id: r.id,
  providerId: r.providerId,
  providerName: r.provider.name,
  component: r.component as CollectionComponent,
  amount: toCents(r.amount),
  reference: r.reference,
  referenceKey: r.referenceKey,
  fromAccount: r.fromAccount,
  toAccount: r.toAccount,
  transferDay: dayFromDate(r.transferDate),
  note: r.note,
  status: r.status as CollectionTransferRecord['status'],
  journalId: r.journalId,
  journalNo: r.journal.journalNo,
  requestedBy: r.requestedBy,
  approvedBy: r.approvedBy,
  createdAt: r.createdAt,
  reversalJournalNo: r.reversalJournalNo,
  reversalReason: r.reversalReason,
  reversedBy: r.reversedBy,
  reversedAt: r.reversedAt,
});

@Injectable()
export class PrismaCollectionTransferRepository implements CollectionTransferRepository {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  create({ transferDay, amount, ...rest }: NewCollectionTransfer): Promise<{ id: string }> {
    return this.db.collectionTransfer.create({
      data: { ...rest, amount: centsToDecimal(amount), transferDate: dateFromDay(transferDay) },
      select: { id: true },
    });
  }

  async find(id: string): Promise<CollectionTransferRecord | null> {
    const row = await this.db.collectionTransfer.findUnique({ where: { id }, include: INCLUDE });
    return row ? toRecord(row) : null;
  }

  async findByReference(referenceKey: string): Promise<CollectionTransferRecord | null> {
    const row = await this.db.collectionTransfer.findUnique({ where: { referenceKey }, include: INCLUDE });
    return row ? toRecord(row) : null;
  }

  async markReversed(
    id: string,
    reversal: { journalNo: string; reason: string; by: string; at: Date; freedReferenceKey: string },
  ): Promise<boolean> {
    const { count } = await this.db.collectionTransfer.updateMany({
      where: { id, status: 'POSTED' },
      data: {
        status: 'REVERSED',
        reversalJournalNo: reversal.journalNo,
        reversalReason: reversal.reason,
        reversedBy: reversal.by,
        reversedAt: reversal.at,
        referenceKey: reversal.freedReferenceKey,
      },
    });
    return count === 1;
  }

  async page(filter: TransferFilter, skip: number, take: number) {
    const where: Prisma.CollectionTransferWhereInput = {
      providerId: filter.providerId,
      component: filter.component,
      status: filter.status,
      transferDate: { gte: dateFromDay(filter.from), lte: dateFromDay(filter.to) },
    };
    const [rows, total] = await Promise.all([
      this.db.collectionTransfer.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      this.db.collectionTransfer.count({ where }),
    ]);
    return { rows: rows.map(toRecord), total };
  }

  async standing(providerId: string): Promise<Map<CollectionComponent, Cents>> {
    const groups = await this.db.collectionTransfer.groupBy({
      by: ['component'],
      where: { providerId, status: 'POSTED' },
      _sum: { amount: true },
    });
    return new Map(groups.map((g) => [g.component as CollectionComponent, toCents(g._sum.amount ?? 0)]));
  }

  async recentAccounts(providerId: string) {
    const rows = await this.db.collectionTransfer.findMany({
      where: { providerId, fromAccount: { not: null }, toAccount: { not: null } },
      select: { component: true, fromAccount: true, toAccount: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const seen = new Set<string>();
    return rows.flatMap((r) => {
      if (seen.has(r.component)) return [];
      seen.add(r.component);
      return [{ component: r.component as CollectionComponent, fromAccount: r.fromAccount!, toAccount: r.toAccount! }];
    });
  }
}
