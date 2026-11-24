import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { centsToDecimal, toCents, type Cents } from '#modules/lending/domain/money.js';
import type {
  PaymentIntentRecord,
  PaymentIntentRepository,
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
  createdAt: r.createdAt,
  completedAt: r.completedAt,
});

const CLAIMABLE = { in: ['PENDING', 'EXPIRED'] };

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

  async claim(
    id: string,
    next: { status: 'COMPLETED' | 'FAILED'; gatewayReference: string | null; failureReason?: string; callbackPayload?: string },
  ): Promise<boolean> {
    const result = await this.prisma.db.paymentIntent.updateMany({
      where: { id, status: CLAIMABLE },
      data: {
        status: next.status,
        gatewayReference: next.gatewayReference,
        ...(next.failureReason !== undefined ? { failureReason: next.failureReason } : {}),
        ...(next.callbackPayload !== undefined ? { callbackPayload: next.callbackPayload } : {}),
        ...(next.status === 'COMPLETED' ? { completedAt: new Date() } : {}),
      },
    });
    return result.count === 1;
  }

  async markFailed(id: string, reason: string): Promise<void> {
    await this.prisma.db.paymentIntent.update({
      where: { id },
      data: { status: 'FAILED', failureReason: reason.slice(0, 1000) },
    });
  }

  async expireBefore(before: Date): Promise<number> {
    const result = await this.prisma.db.paymentIntent.updateMany({
      where: { status: 'PENDING', createdAt: { lt: before } },
      data: { status: 'EXPIRED' },
    });
    return result.count;
  }
}
