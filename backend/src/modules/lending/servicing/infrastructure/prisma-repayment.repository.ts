import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { dateFromDay, dayFromDate, type Day } from '#modules/lending/domain/business-date.js';
import type { GiveBack } from '#modules/lending/domain/backdating.js';
import type { InstallmentAllocation, PaymentAllocation } from '#modules/lending/domain/engine.js';
import { centsToDecimal, toCents, type Cents } from '#modules/lending/domain/money.js';
import { isBankReference, normalizeReference } from '#modules/lending/domain/payment-reference.js';
import { parseJson } from '#modules/lending/domain/validation.js';
import type { RepaymentRecord, RepaymentRepository } from '../application/ports/repayment.repository.js';

type Row = Prisma.RepaymentGetPayload<object>;

const toRecord = (r: Row): RepaymentRecord => ({
  id: r.id,
  receiptNo: r.receiptNo,
  loanId: r.loanId,
  amount: toCents(r.amount),
  valueDay: dayFromDate(r.valueDate),
  receivedAt: r.receivedAt,
  channel: r.channel,
  paymentIntentId: r.paymentIntentId,
  externalReference: r.externalReference,
  paymentSource: r.paymentSource,
  note: r.note,
  allocation: {
    amount: toCents(r.amount),
    penalty: toCents(r.penaltyPortion),
    fee: toCents(r.feePortion),
    interest: toCents(r.interestPortion),
    tax: toCents(r.taxPortion),
    principal: toCents(r.principalPortion),
    excess: toCents(r.excessPortion),
    installments: (parseJson(r.allocation, []) as InstallmentAllocation[]) ?? [],
  },
  journalId: r.journalId,
  giveBack: parseJson(r.giveBack, null) as GiveBack | null,
  giveBackJournalId: r.giveBackJournalId,
  status: r.status,
  reversedAt: r.reversedAt,
  reversalReason: r.reversalReason,
});

@Injectable()
export class PrismaRepaymentRepository implements RepaymentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async referenceClash(
    providerId: string,
    reference: string,
    ownIntentId: string | null = null,
  ): Promise<string | null> {
    const referenceKey = normalizeReference(reference);
    if (!referenceKey) return null;
    const scope = isBankReference(referenceKey) ? {} : { loan: { providerId } };
    const receipt = await this.prisma.db.repayment.findFirst({
      where: { status: 'POSTED', referenceKey, ...scope },
      select: { receiptNo: true },
    });
    if (receipt) return receipt.receiptNo;
    // Money for a loan that could not take it any more has no receipt: it is held on the loan.
    const held = await this.prisma.db.paymentIntent.findFirst({
      where: {
        status: 'COMPLETED',
        gatewayReference: referenceKey,
        repayments: { none: {} },
        ...(ownIntentId ? { id: { not: ownIntentId } } : {}),
        ...scope,
      },
      select: { loan: { select: { loanNumber: true } } },
    });
    return held ? `a payment held on ${held.loan.loanNumber}` : null;
  }

  async create(r: {
    receiptNo: string;
    loanId: string;
    amount: Cents;
    valueDay: Day;
    channel: string;
    paymentIntentId: string | null;
    externalReference: string | null;
    paymentSource?: string | null;
    note?: string | null;
    allocation: PaymentAllocation;
    journalId: string;
    giveBack?: GiveBack | null;
    giveBackJournalId?: string | null;
    createdById: string | null;
  }): Promise<RepaymentRecord> {
    const row = await this.prisma.db.repayment.create({
      data: {
        receiptNo: r.receiptNo,
        loanId: r.loanId,
        amount: centsToDecimal(r.amount),
        valueDate: dateFromDay(r.valueDay),
        channel: r.channel,
        paymentIntentId: r.paymentIntentId,
        externalReference: r.externalReference,
        referenceKey: normalizeReference(r.externalReference).slice(0, 100) || null,
        paymentSource: r.paymentSource ?? null,
        note: r.note?.slice(0, 500) ?? null,
        principalPortion: centsToDecimal(r.allocation.principal),
        interestPortion: centsToDecimal(r.allocation.interest),
        feePortion: centsToDecimal(r.allocation.fee),
        penaltyPortion: centsToDecimal(r.allocation.penalty),
        taxPortion: centsToDecimal(r.allocation.tax),
        excessPortion: centsToDecimal(r.allocation.excess),
        allocation: JSON.stringify(r.allocation.installments),
        journalId: r.journalId,
        giveBack: r.giveBack ? JSON.stringify(r.giveBack) : null,
        giveBackJournalId: r.giveBackJournalId ?? null,
        createdById: r.createdById,
      },
    });
    return toRecord(row);
  }

  async find(id: string): Promise<RepaymentRecord | null> {
    const row = await this.prisma.db.repayment.findUnique({ where: { id } });
    return row ? toRecord(row) : null;
  }

  async forLoan(loanId: string): Promise<RepaymentRecord[]> {
    const rows = await this.prisma.db.repayment.findMany({ where: { loanId }, orderBy: { receivedAt: 'desc' } });
    return rows.map(toRecord);
  }

  async markReversed(id: string, reversalJournalId: string, reason: string): Promise<void> {
    await this.prisma.db.repayment.update({
      where: { id },
      data: {
        status: 'REVERSED',
        reversedAt: new Date(),
        reversalJournalId,
        reversalReason: reason.slice(0, 1000),
      },
    });
  }
}
