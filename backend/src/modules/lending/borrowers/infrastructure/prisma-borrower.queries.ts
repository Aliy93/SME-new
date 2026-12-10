import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { phoneSearchTerm } from '#modules/lending/domain/format.js';
import { toCents } from '#modules/lending/domain/money.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';
import { borrowersIn } from '#modules/lending/kernel/infrastructure/staff-scope.where.js';
import type { BorrowerQueries } from '../application/ports/borrower-queries.port.js';

@Injectable()
export class PrismaBorrowerQueries implements BorrowerQueries {
  constructor(private readonly prisma: PrismaService) {}

  async page(
    filter: StaffScope & { search?: string; npl?: boolean; status?: string },
    page: number,
    pageSize: number,
  ) {
    const where: Prisma.BorrowerWhereInput = {
      ...borrowersIn(filter),
      // Provider staff see borrowers who have dealt with their provider.
      ...(filter.providerId ? { applications: { some: { providerId: filter.providerId } } } : {}),
      ...(filter.npl ? { isNpl: true } : {}),
      ...(filter.status ? { status: filter.status } : { NOT: { status: 'MERGED' } }),
    };
    const q = filter.search?.trim();
    if (q) {
      // The search box promises "name, phone or account".
      where.OR = [
        { phoneNumber: { contains: phoneSearchTerm(q) ?? q } },
        { fullName: { contains: q } },
        { accounts: { some: { accountNumber: { contains: q } } } },
      ];
    }
    const [rows, total] = await Promise.all([
      this.prisma.db.borrower.findMany({
        where,
        include: {
          _count: { select: { loans: true } },
          loans: {
            where: { status: 'ACTIVE', ...(filter.providerId ? { providerId: filter.providerId } : {}) },
            select: { daysPastDue: true },
          },
        },
        orderBy: { lastSeenAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.db.borrower.count({ where }),
    ]);
    return {
      total,
      rows: rows.map((b) => ({
        id: b.id,
        phoneNumber: b.phoneNumber,
        fullName: b.fullName,
        status: b.status,
        isNpl: b.isNpl,
        branchCode: b.branchCode,
        loanCount: b._count.loans,
        activeLoans: b.loans.length,
        maxDaysPastDue: Math.max(0, ...b.loans.map((l) => l.daysPastDue)),
        lastSeenAt: b.lastSeenAt,
      })),
    };
  }

  async applications(borrowerId: string, providerId: string | null, take: number) {
    const rows = await this.prisma.db.loanApplication.findMany({
      where: { borrowerId, ...(providerId ? { providerId } : {}) },
      include: { product: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take,
    });
    return rows.map((a) => ({
      id: a.id,
      applicationNo: a.applicationNo,
      productName: a.product.name,
      status: a.status,
      requestedAmount: toCents(a.requestedAmount),
      createdAt: a.createdAt,
    }));
  }

  async dataRows(phoneNumbers: readonly string[], providerId: string | null) {
    if (!phoneNumbers.length) return [];
    const rows = await this.prisma.db.borrowerDataRow.findMany({
      where: {
        borrowerKey: { in: [...phoneNumbers] },
        ...(providerId ? { config: { providerId } } : {}),
      },
      include: { config: { select: { name: true, provider: { select: { name: true } } } } },
    });
    return rows.map((r) => ({
      dataSet: r.config.name,
      providerName: r.config.provider.name,
      data: r.data,
      updatedAt: r.updatedAt,
    }));
  }
}
