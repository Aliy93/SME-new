import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import type { StaffUnit, StaffUnitKind } from '#modules/lending/domain/branches.js';
import type { StaffScopeRepository } from '../application/ports/staff-scope.repository.js';

@Injectable()
export class PrismaStaffScopeRepository implements StaffScopeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async providerOf(userId: string): Promise<string | null> {
    const row = await this.prisma.db.lendingStaffScope.findUnique({
      where: { userId },
      select: { providerId: true },
    });
    return row?.providerId ?? null;
  }

  async assign(userId: string, providerId: string | null, actorId: string): Promise<void> {
    if (providerId === null) {
      await this.prisma.db.lendingStaffScope.deleteMany({ where: { userId } });
      return;
    }
    await this.prisma.db.lendingStaffScope.upsert({
      where: { userId },
      create: { userId, providerId, updatedById: actorId },
      update: { providerId, updatedById: actorId },
    });
  }

  async providersOf(userIds: readonly string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.prisma.db.lendingStaffScope.findMany({
      where: { userId: { in: [...userIds] } },
      select: { userId: true, providerId: true },
    });
    return new Map(rows.map((r) => [r.userId, r.providerId]));
  }

  async usersOf(providerId: string): Promise<string[]> {
    const rows = await this.prisma.db.lendingStaffScope.findMany({
      where: { providerId },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  async unitsOf(userId: string): Promise<StaffUnit[]> {
    return (await this.unitsOfUsers([userId])).get(userId) ?? [];
  }

  async unitsOfUsers(userIds: readonly string[]): Promise<Map<string, StaffUnit[]>> {
    const units = new Map<string, StaffUnit[]>();
    if (userIds.length === 0) return units;
    const rows = await this.prisma.db.lendingStaffUnit.findMany({
      where: { userId: { in: [...userIds] } },
      orderBy: [{ kind: 'asc' }, { code: 'asc' }],
    });
    for (const row of rows) {
      const own = units.get(row.userId) ?? [];
      own.push({ kind: row.kind as StaffUnitKind, code: row.code });
      units.set(row.userId, own);
    }
    return units;
  }

  async assignUnits(userId: string, units: readonly StaffUnit[], actorId: string): Promise<void> {
    await this.prisma.db.lendingStaffUnit.deleteMany({ where: { userId } });
    if (units.length === 0) return;
    await this.prisma.db.lendingStaffUnit.createMany({
      data: units.map((u) => ({ userId, kind: u.kind, code: u.code, updatedById: actorId })),
    });
  }
}
