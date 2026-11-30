import { Injectable } from '@nestjs/common';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { toCents } from '#modules/lending/domain/money.js';
import { recordsIn } from '#modules/lending/kernel/infrastructure/staff-scope.where.js';
import type {
  CatalogueQueries,
  ProductFigures,
  ProviderFigures,
} from '../application/ports/catalogue-queries.port.js';

@Injectable()
export class PrismaCatalogueQueries implements CatalogueQueries {
  constructor(private readonly prisma: PrismaService) {}

  async providerFigures(providerIds: readonly string[]): Promise<Map<string, ProviderFigures>> {
    if (!providerIds.length) return new Map();
    const ids = [...providerIds];
    const [products, accounts] = await Promise.all([
      this.prisma.db.loanProduct.groupBy({
        by: ['providerId'],
        where: { providerId: { in: ids }, deletedAt: null },
        _count: { _all: true },
      }),
      this.prisma.db.ledgerAccount.findMany({
        where: { providerId: { in: ids }, systemKey: { in: ['CASH', 'LOANS_RECEIVABLE'] } },
        select: { providerId: true, systemKey: true, balance: true },
      }),
    ]);
    const out = new Map<string, ProviderFigures>(
      ids.map((id) => [id, { productCount: 0, cash: 0, loansReceivable: 0 }]),
    );
    for (const p of products) out.get(p.providerId)!.productCount = p._count._all;
    for (const a of accounts) {
      const figures = out.get(a.providerId)!;
      if (a.systemKey === 'CASH') figures.cash = toCents(a.balance);
      else figures.loansReceivable = toCents(a.balance);
    }
    return out;
  }

  async productFigures(
    productIds: readonly string[],
    branches: readonly string[] | null,
  ): Promise<Map<string, ProductFigures>> {
    if (!productIds.length) return new Map();
    const ids = [...productIds];
    const inBranches = recordsIn({ branches });
    const [all, open, waiting] = await Promise.all([
      this.prisma.db.loan.groupBy({ by: ['productId'], where: { productId: { in: ids }, ...inBranches }, _count: { _all: true } }),
      this.prisma.db.loan.groupBy({
        by: ['productId'],
        where: { productId: { in: ids }, status: { in: ['ACTIVE', 'PENDING_DISBURSEMENT'] }, ...inBranches },
        _count: { _all: true },
      }),
      this.prisma.db.loanApplication.groupBy({
        by: ['productId'],
        // Open applications: with a loan officer, or waiting for the borrower's documents.
        where: { productId: { in: ids }, status: { in: ['SUBMITTED', 'AWAITING_DOCUMENTS'] }, ...inBranches },
        _count: { _all: true },
      }),
    ]);
    const out = new Map<string, ProductFigures>(
      ids.map((id) => [id, { loanCount: 0, openLoanCount: 0, waitingApplications: 0 }]),
    );
    for (const r of all) out.get(r.productId)!.loanCount = r._count._all;
    for (const r of open) out.get(r.productId)!.openLoanCount = r._count._all;
    for (const r of waiting) out.get(r.productId)!.waitingApplications = r._count._all;
    return out;
  }

  providerProducts(providerId: string) {
    return this.prisma.db.loanProduct.findMany({
      where: { providerId, deletedAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, name: true, code: true, status: true },
    });
  }

  activeBorrowerCount(): Promise<number> {
    return this.prisma.db.borrower.count({ where: { status: 'ACTIVE' } });
  }

  async scoringSamples(providerId: string, configIds: readonly string[], take: number) {
    const profiles = await this.prisma.db.borrowerCoreBankingProfile.findMany({
      orderBy: { attemptedAt: 'desc' },
      take,
      select: { values: true },
    });
    const rows: string[] = [];
    for (const configId of configIds) {
      const found = await this.prisma.db.borrowerDataRow.findMany({
        where: { configId, config: { providerId } },
        orderBy: { updatedAt: 'desc' },
        take,
        select: { data: true },
      });
      rows.push(...found.map((r) => r.data));
    }
    return { profiles: profiles.map((p) => p.values), rows };
  }
}
