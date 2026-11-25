import { Injectable } from '@nestjs/common';
import { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type {
  LogFilter,
  NotificationLogEntry,
  NotificationLogRepository,
  SavedTemplate,
  TemplateRepository,
} from '../application/ports/notification.repositories.js';

@Injectable()
export class PrismaTemplateRepository implements TemplateRepository {
  constructor(private readonly prisma: PrismaService) {}

  get(code: string): Promise<SavedTemplate | null> {
    return this.prisma.db.notificationTemplate.findUnique({ where: { code } });
  }

  all(): Promise<SavedTemplate[]> {
    return this.prisma.db.notificationTemplate.findMany();
  }

  async save(
    code: string,
    values: { bodyEn: string; bodyAm: string | null; active: boolean },
    actorId: string,
  ): Promise<void> {
    await this.prisma.db.notificationTemplate.upsert({
      where: { code },
      create: { code, ...values, updatedById: actorId },
      update: { ...values, updatedById: actorId },
    });
  }
}

@Injectable()
export class PrismaNotificationLogRepository implements NotificationLogRepository {
  constructor(private readonly prisma: PrismaService) {}

  async record(entry: Parameters<NotificationLogRepository['record']>[0]): Promise<void> {
    await this.prisma.db.notificationLog.create({
      data: { ...entry, body: entry.body.slice(0, 2000) },
    });
  }

  async page(filter: LogFilter, page: number, pageSize: number) {
    if (filter.branches) return this.pageOfBranches(filter, filter.branches, page, pageSize);
    const where = {
      ...(filter.providerId ? { providerId: filter.providerId } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.template ? { template: filter.template } : {}),
      ...(filter.recipient ? { recipient: { contains: filter.recipient } } : {}),
      ...(filter.from || filter.to
        ? {
            createdAt: {
              ...(filter.from ? { gte: filter.from } : {}),
              ...(filter.to ? { lte: filter.to } : {}),
            },
          }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.db.notificationLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.db.notificationLog.count({ where }),
    ]);
    return { rows: rows as NotificationLogEntry[], total };
  }

  /**
   * The log keeps the number a message went to, not a borrower: the numbers of
   * a branch's borrowers decide.
   */
  private conditions(filter: LogFilter, branches: readonly string[]): Prisma.Sql {
    const all: Prisma.Sql[] = [
      branches.length
        ? Prisma.sql`EXISTS (
            SELECT 1 FROM [dbo].[BorrowerPhone] p
            JOIN [dbo].[Borrower] b ON b.[id] = p.[borrowerId]
            WHERE p.[phoneNumber] = l.[recipient] AND b.[branchCode] IN (${Prisma.join([...branches])})
          )`
        : Prisma.sql`1 = 0`,
    ];
    if (filter.providerId) all.push(Prisma.sql`l.[providerId] = ${filter.providerId}`);
    if (filter.status) all.push(Prisma.sql`l.[status] = ${filter.status}`);
    if (filter.template) all.push(Prisma.sql`l.[template] = ${filter.template}`);
    if (filter.recipient) all.push(Prisma.sql`CHARINDEX(${filter.recipient}, l.[recipient]) > 0`);
    if (filter.from) all.push(Prisma.sql`l.[createdAt] >= ${filter.from}`);
    if (filter.to) all.push(Prisma.sql`l.[createdAt] <= ${filter.to}`);
    return Prisma.join(all, ' AND ');
  }

  private async pageOfBranches(
    filter: LogFilter,
    branches: readonly string[],
    page: number,
    pageSize: number,
  ) {
    const where = this.conditions(filter, branches);
    const [ids, counted] = await Promise.all([
      this.prisma.db.$queryRaw<Array<{ id: string }>>`
        SELECT l.[id] FROM [dbo].[NotificationLog] l WHERE ${where}
        ORDER BY l.[createdAt] DESC, l.[id]
        OFFSET ${(page - 1) * pageSize} ROWS FETCH NEXT ${pageSize} ROWS ONLY`,
      this.prisma.db.$queryRaw<Array<{ total: number }>>`
        SELECT COUNT(*) AS [total] FROM [dbo].[NotificationLog] l WHERE ${where}`,
    ]);
    const rows = await this.prisma.db.notificationLog.findMany({
      where: { id: { in: ids.map((r) => r.id) } },
      orderBy: { createdAt: 'desc' },
    });
    return { rows: rows as NotificationLogEntry[], total: Number(counted[0]?.total ?? 0) };
  }

  async statusCounts(
    since: Date,
    { providerId, branches }: Pick<LogFilter, 'providerId' | 'branches'>,
  ): Promise<Record<string, number>> {
    if (branches) {
      const where = this.conditions({ providerId, from: since }, branches);
      const rows = await this.prisma.db.$queryRaw<Array<{ status: string; total: number }>>`
        SELECT l.[status], COUNT(*) AS [total] FROM [dbo].[NotificationLog] l WHERE ${where}
        GROUP BY l.[status]`;
      return Object.fromEntries(rows.map((r) => [r.status, Number(r.total)]));
    }
    const rows = await this.prisma.db.notificationLog.groupBy({
      by: ['status'],
      where: { createdAt: { gte: since }, ...(providerId ? { providerId } : {}) },
      _count: { _all: true },
    });
    return Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  }
}
