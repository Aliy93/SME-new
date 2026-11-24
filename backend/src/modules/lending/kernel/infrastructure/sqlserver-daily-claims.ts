import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { dayToIso, type Day } from '#modules/lending/domain/business-date.js';
import type { DailyClaims } from '../application/ports/daily-claims.port.js';

/**
 * The day's claim kept in SQL Server, in the same `SystemSetting` row SME
 * used (`job.<name>.lastDay`): durable across restarts, shared by every
 * instance, and continuous with the claims SME already made. A conditional
 * update takes it; the first-ever claim races on the primary key.
 */
@Injectable()
export class SqlServerDailyClaims implements DailyClaims {
  constructor(private readonly prisma: PrismaService) {}

  async claim(job: string, day: Day): Promise<boolean> {
    const key = `job.${job}.lastDay`;
    const value = dayToIso(day);
    const db = this.prisma.db;
    const updated = await db.systemSetting.updateMany({ where: { key, NOT: { value } }, data: { value } });
    if (updated.count === 1) return true;
    if (await db.systemSetting.findUnique({ where: { key }, select: { key: true } })) return false;
    try {
      await db.systemSetting.create({ data: { key, value } });
      return true;
    } catch {
      return false; // another instance created it first
    }
  }
}
