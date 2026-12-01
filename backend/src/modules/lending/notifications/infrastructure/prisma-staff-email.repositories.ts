import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type {
  SavedStaffEmail,
  StaffEmailLogEntry,
  StaffEmailLogFilter,
  StaffEmailLogRepository,
  StaffEmailTemplateRepository,
} from '../application/ports/staff-email.repositories.js';

@Injectable()
export class PrismaStaffEmailTemplateRepository implements StaffEmailTemplateRepository {
  constructor(private readonly prisma: PrismaService) {}

  get(code: string): Promise<SavedStaffEmail | null> {
    return this.prisma.db.staffEmailTemplate.findUnique({ where: { code } });
  }

  all(): Promise<SavedStaffEmail[]> {
    return this.prisma.db.staffEmailTemplate.findMany();
  }

  async save(
    code: string,
    values: { subject: string; body: string; active: boolean },
    actorId: string,
  ): Promise<void> {
    await this.prisma.db.staffEmailTemplate.upsert({
      where: { code },
      create: { code, ...values, updatedById: actorId },
      update: { ...values, updatedById: actorId },
    });
  }
}

@Injectable()
export class PrismaStaffEmailLogRepository implements StaffEmailLogRepository {
  constructor(private readonly prisma: PrismaService) {}

  async record(entries: Parameters<StaffEmailLogRepository['record']>[0]): Promise<void> {
    if (entries.length === 0) return;
    await this.prisma.db.staffEmailLog.createMany({
      data: entries.map((e) => ({
        ...e,
        recipientName: e.recipientName?.slice(0, 200) ?? null,
        subject: e.subject.slice(0, 300),
        body: e.body.slice(0, 2000),
        error: e.error?.slice(0, 1000) ?? null,
      })),
    });
  }

  /** Provider and branch confinement, then the filters on the page. */
  private where(filter: StaffEmailLogFilter) {
    const recipient = filter.recipient?.trim();
    return {
      ...(filter.providerId ? { providerId: filter.providerId } : {}),
      ...(filter.branches ? { branchCode: { in: [...filter.branches] } } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.template ? { template: filter.template } : {}),
      ...(recipient
        ? { OR: [{ recipient: { contains: recipient } }, { recipientName: { contains: recipient } }] }
        : {}),
      ...(filter.from || filter.to
        ? {
            createdAt: {
              ...(filter.from ? { gte: filter.from } : {}),
              ...(filter.to ? { lte: filter.to } : {}),
            },
          }
        : {}),
    };
  }

  async page(filter: StaffEmailLogFilter, page: number, pageSize: number) {
    const where = this.where(filter);
    const [rows, total] = await Promise.all([
      this.prisma.db.staffEmailLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.db.staffEmailLog.count({ where }),
    ]);
    return { rows: rows as StaffEmailLogEntry[], total };
  }

  async statusCounts(since: Date, scope: Pick<StaffEmailLogFilter, 'providerId' | 'branches'>) {
    const rows = await this.prisma.db.staffEmailLog.groupBy({
      by: ['status'],
      where: { ...this.where(scope), createdAt: { gte: since } },
      _count: { _all: true },
    });
    return Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  }
}
