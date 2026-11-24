import { Injectable } from '@nestjs/common';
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

  async statusCounts(since: Date, providerId: string | null): Promise<Record<string, number>> {
    const rows = await this.prisma.db.notificationLog.groupBy({
      by: ['status'],
      where: { createdAt: { gte: since }, ...(providerId ? { providerId } : {}) },
      _count: { _all: true },
    });
    return Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  }
}
