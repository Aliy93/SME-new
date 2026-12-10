import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { phoneSearchTerm } from '#modules/lending/domain/format.js';
import { centsToDecimal, toCents, type Cents } from '#modules/lending/domain/money.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';
import { recordsIn } from '#modules/lending/kernel/infrastructure/staff-scope.where.js';
import type {
  PaymentFailure,
  PaymentIntentRecord,
  PaymentIntentRepository,
  UnbookedPaymentRow,
} from '../application/ports/payment-intent.repository.js';

type Row = Prisma.PaymentIntentGetPayload<object>;

const toRecord = (r: Row): PaymentIntentRecord => ({
  id: r.id,
  transactionId: r.transactionId,
  loanId: r.loanId,
  borrowerId: r.borrowerId,
  amount: toCents(r.amount),
  channel: r.channel,
  status: r.status,
  transactionTime: r.transactionTime,
  collectionAccountNo: r.collectionAccountNo,
  gatewayReference: r.gatewayReference,
  failureReason: r.failureReason,
  failureCode: r.failureCode,
  reportedAmount: r.reportedAmount === null ? null : toCents(r.reportedAmount),
  createdAt: r.createdAt,
  completedAt: r.completedAt,
});

const CLAIMABLE = { in: ['PENDING', 'EXPIRED'] };
const NOT_BOOKED = ['PENDING', 'EXPIRED', 'FAILED'];

@Injectable()
export class PrismaPaymentIntentRepository implements PaymentIntentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(intent: {
    transactionId: string;
    loanId: string;
    borrowerId: string;
    amount: Cents;
    channel: 'SUPERAPP' | 'TEST';
    status: 'PENDING' | 'COMPLETED';
    transactionTime: string;
    collectionAccountNo: string | null;
  }): Promise<PaymentIntentRecord> {
    const row = await this.prisma.db.paymentIntent.create({
      data: {
        ...intent,
        amount: centsToDecimal(intent.amount),
        completedAt: intent.status === 'COMPLETED' ? new Date() : null,
      },
    });
    return toRecord(row);
  }

  async byTransactionId(transactionId: string): Promise<PaymentIntentRecord | null> {
    const row = await this.prisma.db.paymentIntent.findUnique({ where: { transactionId } });
    return row ? toRecord(row) : null;
  }

  async find(id: string): Promise<PaymentIntentRecord | null> {
    const row = await this.prisma.db.paymentIntent.findUnique({ where: { id } });
    return row ? toRecord(row) : null;
  }

  async inFlight(loanId: string, since: Date): Promise<boolean> {
    const row = await this.prisma.db.paymentIntent.findFirst({
      where: { loanId, status: 'PENDING', createdAt: { gt: since } },
      select: { id: true },
    });
    return Boolean(row);
  }

  async pendingFor(loanId: string, since: Date): Promise<PaymentIntentRecord | null> {
    const row = await this.prisma.db.paymentIntent.findFirst({
      where: { loanId, status: 'PENDING', createdAt: { gt: since } },
      orderBy: { createdAt: 'desc' },
    });
    return row ? toRecord(row) : null;
  }

  async pendingForBorrower(borrowerId: string, since: Date): Promise<PaymentIntentRecord | null> {
    const row = await this.prisma.db.paymentIntent.findFirst({
      where: { borrowerId, status: 'PENDING', createdAt: { gt: since } },
      orderBy: { createdAt: 'desc' },
    });
    return row ? toRecord(row) : null;
  }

  async claim(
    id: string,
    next: {
      status: 'COMPLETED' | 'FAILED';
      gatewayReference: string | null;
      failureReason?: string;
      failureCode?: PaymentFailure;
      reportedAmount?: Cents | null;
      callbackPayload?: string;
    },
  ): Promise<boolean> {
    const result = await this.prisma.db.paymentIntent.updateMany({
      where: { id, status: CLAIMABLE },
      data: {
        status: next.status,
        gatewayReference: next.gatewayReference,
        ...(next.failureReason !== undefined ? { failureReason: next.failureReason } : {}),
        ...(next.failureCode !== undefined ? { failureCode: next.failureCode } : {}),
        ...(next.reportedAmount != null ? { reportedAmount: centsToDecimal(next.reportedAmount) } : {}),
        ...(next.callbackPayload !== undefined ? { callbackPayload: next.callbackPayload } : {}),
        ...(next.status === 'COMPLETED' ? { completedAt: new Date() } : {}),
      },
    });
    return result.count === 1;
  }

  async settle(
    id: string,
    next: { gatewayReference: string; settledById: string; note: string | null },
  ): Promise<boolean> {
    const result = await this.prisma.db.paymentIntent.updateMany({
      where: { id, status: { in: NOT_BOOKED } },
      data: {
        status: 'COMPLETED',
        gatewayReference: next.gatewayReference,
        settledById: next.settledById,
        settlementNote: next.note?.slice(0, 500) ?? null,
        completedAt: new Date(),
      },
    });
    return result.count === 1;
  }

  async markFailed(id: string, reason: string): Promise<void> {
    await this.prisma.db.paymentIntent.update({
      where: { id },
      data: { status: 'FAILED', failureReason: reason.slice(0, 1000), failureCode: 'NOT_STARTED' },
    });
  }

  async unbooked(
    filter: StaffScope & { status?: string; search?: string; loanId?: string; waitingSince: Date },
    page: number,
    pageSize: number,
  ): Promise<{ rows: UnbookedPaymentRow[]; total: number }> {
    const pending: Prisma.PaymentIntentWhereInput = {
      status: 'PENDING',
      createdAt: { lte: filter.waitingSince },
    };
    const q = filter.search?.trim();
    const where: Prisma.PaymentIntentWhereInput = {
      channel: 'SUPERAPP',
      AND: [
        filter.status === 'PENDING'
          ? pending
          : filter.status
            ? { status: filter.status }
            : { OR: [pending, { status: { in: ['EXPIRED', 'FAILED'] } }] },
        { loan: recordsIn(filter) },
        ...(filter.loanId ? [{ loanId: filter.loanId }] : []),
        ...(q
          ? [
              {
                OR: [
                  { transactionId: { contains: q } },
                  { gatewayReference: { contains: q } },
                  { loan: { loanNumber: { contains: q } } },
                  { borrower: { phoneNumber: { contains: phoneSearchTerm(q) ?? q } } },
                  { borrower: { fullName: { contains: q } } },
                ],
              },
            ]
          : []),
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.db.paymentIntent.findMany({
        where,
        include: {
          loan: {
            select: {
              id: true,
              loanNumber: true,
              status: true,
              borrower: { select: { fullName: true, phoneNumber: true } },
              provider: { select: { name: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.db.paymentIntent.count({ where }),
    ]);
    return {
      total,
      rows: rows.map((r) => ({
        ...toRecord(r),
        loan: {
          id: r.loan.id,
          loanNumber: r.loan.loanNumber,
          status: r.loan.status,
          borrower: r.loan.borrower,
          providerName: r.loan.provider.name,
        },
      })),
    };
  }

  async expireBefore(before: Date): Promise<number> {
    const result = await this.prisma.db.paymentIntent.updateMany({
      where: { status: 'PENDING', createdAt: { lt: before } },
      data: { status: 'EXPIRED' },
    });
    return result.count;
  }
}
