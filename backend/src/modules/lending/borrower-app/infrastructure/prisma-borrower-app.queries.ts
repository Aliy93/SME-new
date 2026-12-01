import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { toCents } from '#modules/lending/domain/money.js';
import { toLoanRecord } from '#modules/lending/servicing/infrastructure/prisma-loan.repository.js';
import type {
  BorrowerAppQueries,
  BorrowerApplicationRow,
  BorrowerLoanRow,
} from '../application/ports/borrower-app-queries.port.js';

const LOAN_INCLUDE = {
  installments: { orderBy: { number: 'asc' } },
  product: { select: { name: true } },
  provider: { select: { name: true } },
} satisfies Prisma.LoanInclude;

const APP_INCLUDE = {
  product: { select: { name: true } },
  provider: { select: { name: true } },
} satisfies Prisma.LoanApplicationInclude;

type AppRow = Prisma.LoanApplicationGetPayload<{ include: typeof APP_INCLUDE }>;

const toApplication = (a: AppRow): BorrowerApplicationRow => ({
  id: a.id,
  applicationNo: a.applicationNo,
  productId: a.productId,
  productName: a.product.name,
  providerId: a.providerId,
  providerName: a.provider.name,
  requestedAmount: toCents(a.requestedAmount),
  approvedAmount: a.approvedAmount === null ? null : toCents(a.approvedAmount),
  status: a.status,
  reviewNote: a.reviewNote,
  loanId: a.loanId,
  documentSnapshot: a.documentSnapshot,
  createdAt: a.createdAt,
});

@Injectable()
export class PrismaBorrowerAppQueries implements BorrowerAppQueries {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  providers(phoneNumbers: readonly string[]) {
    return this.db.loanProvider.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        products: {
          some: {
            status: 'ACTIVE',
            deletedAt: null,
            OR: [
              { eligibilityListId: null },
              { eligibilityList: { entries: { some: { phoneNumber: { in: [...phoneNumbers] } } } } },
            ],
          },
        },
      },
      select: { id: true, name: true, colorHex: true, icon: true },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async loans(borrowerId: string, options: { open?: boolean; take: number }): Promise<BorrowerLoanRow[]> {
    const rows = await this.db.loan.findMany({
      where: { borrowerId, ...(options.open ? { status: { in: ['ACTIVE', 'PENDING_DISBURSEMENT'] } } : {}) },
      include: LOAN_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: options.take,
    });
    return rows.map((r) => ({ loan: toLoanRecord(r), productName: r.product.name, providerName: r.provider.name }));
  }

  async unconfirmedPayouts(loanIds: readonly string[]): Promise<Set<string>> {
    if (loanIds.length === 0) return new Set();
    const rows = await this.db.disbursementAttempt.findMany({
      where: { loanId: { in: [...loanIds] }, status: 'UNCONFIRMED' },
      select: { loanId: true },
    });
    return new Set(rows.map((r) => r.loanId));
  }

  async loan(borrowerId: string, loanId: string): Promise<BorrowerLoanRow | null> {
    const r = await this.db.loan.findFirst({ where: { id: loanId, borrowerId }, include: LOAN_INCLUDE });
    return r ? { loan: toLoanRecord(r), productName: r.product.name, providerName: r.provider.name } : null;
  }

  async applications(borrowerId: string, options: { statuses?: readonly string[]; take: number }) {
    const rows = await this.db.loanApplication.findMany({
      where: { borrowerId, ...(options.statuses ? { status: { in: [...options.statuses] } } : {}) },
      include: APP_INCLUDE,
      orderBy: { createdAt: 'desc' },
      take: options.take,
    });
    return rows.map(toApplication);
  }

  async application(borrowerId: string, id: string) {
    const row = await this.db.loanApplication.findFirst({ where: { id, borrowerId }, include: APP_INCLUDE });
    return row ? toApplication(row) : null;
  }

  async payment(borrowerId: string, transactionId: string) {
    const intent = await this.db.paymentIntent.findFirst({
      where: { transactionId, borrowerId },
      select: { status: true, loanId: true, repayments: { select: { receiptNo: true }, take: 1 } },
    });
    return intent
      ? { status: intent.status, loanId: intent.loanId, receiptNo: intent.repayments[0]?.receiptNo ?? null }
      : null;
  }

  async loanSummary(borrowerId: string) {
    const [grouped, total] = await Promise.all([
      this.db.loan.groupBy({ by: ['status'], where: { borrowerId }, _count: { _all: true } }),
      this.db.loan.aggregate({ where: { borrowerId }, _sum: { principalAmount: true } }),
    ]);
    return {
      byStatus: Object.fromEntries(grouped.map((g) => [g.status, g._count._all])),
      borrowed: toCents(total._sum.principalAmount),
    };
  }

  async acceptedTerms(borrowerId: string): Promise<string[]> {
    const rows = await this.db.termsAcceptance.findMany({ where: { borrowerId }, select: { termsId: true } });
    return rows.map((r) => r.termsId);
  }
}
