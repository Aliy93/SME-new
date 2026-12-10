import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import {
  dateFromDay,
  dayFromDate,
  dayFromInstant,
  dayStart,
  type Day,
} from '#modules/lending/domain/business-date.js';
import { phoneSearchTerm } from '#modules/lending/domain/format.js';
import { toCents } from '#modules/lending/domain/money.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';
import { recordsIn } from '#modules/lending/kernel/infrastructure/staff-scope.where.js';
import type { RepaymentRecord } from '../application/ports/repayment.repository.js';
import type {
  LoanContext,
  LoanFilter,
  LoanListRow,
  RepaymentRow,
  ServicingQueries,
} from '../application/ports/servicing-queries.port.js';
import type { LoanRecord } from '../domain/loan.js';
import { PrismaRepaymentRepository } from './prisma-repayment.repository.js';

const LOAN_SUMMARY = {
  select: {
    id: true,
    loanNumber: true,
    borrower: { select: { fullName: true, phoneNumber: true } },
    provider: { select: { name: true, collectionAccountNo: true } },
  },
} as const;

@Injectable()
export class PrismaServicingQueries implements ServicingQueries {
  private readonly repaymentRecords: PrismaRepaymentRepository;

  constructor(private readonly prisma: PrismaService) {
    this.repaymentRecords = new PrismaRepaymentRepository(prisma);
  }

  private get db() {
    return this.prisma.db;
  }

  async loans(filter: LoanFilter, page: number, pageSize: number) {
    const where: Prisma.LoanWhereInput = {
      ...recordsIn(filter),
      ...(filter.borrowerId ? { borrowerId: filter.borrowerId } : {}),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.overdue ? { daysPastDue: { gt: 0 }, status: 'ACTIVE' } : {}),
    };
    const q = filter.search?.trim();
    if (q) {
      where.OR = [
        { loanNumber: { contains: q } },
        { borrower: { phoneNumber: { contains: phoneSearchTerm(q) ?? q } } },
        { borrower: { fullName: { contains: q } } },
        // The search box promises "loan number, borrower or account".
        { disbursementAccount: { contains: q } },
        { borrower: { accounts: { some: { accountNumber: { contains: q } } } } },
      ];
    }
    const [rows, total] = await Promise.all([
      this.db.loan.findMany({
        where,
        include: {
          borrower: { select: { id: true, phoneNumber: true, fullName: true, branchCode: true } },
          product: { select: { name: true } },
          provider: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.loan.count({ where }),
    ]);
    return {
      total,
      rows: rows.map(
        (l): LoanListRow => ({
          id: l.id,
          loanNumber: l.loanNumber,
          status: l.status,
          principal: toCents(l.principalAmount),
          outstanding:
            toCents(l.principalOutstanding) +
            toCents(l.interestOutstanding) +
            toCents(l.feeOutstanding) +
            toCents(l.penaltyOutstanding) +
            toCents(l.taxOutstanding),
          daysPastDue: l.daysPastDue,
          borrower: l.borrower,
          productName: l.product.name,
          providerName: l.provider.name,
          disbursementDay: l.disbursementDate ? dayFromDate(l.disbursementDate) : null,
          maturityDay: l.maturityDate ? dayFromDate(l.maturityDate) : null,
          createdAt: l.createdAt,
        }),
      ),
    };
  }

  async loanContext(loan: LoanRecord): Promise<LoanContext> {
    const row = await this.db.loan.findUniqueOrThrow({
      where: { id: loan.id },
      include: {
        product: { select: { name: true } },
        provider: { select: { name: true } },
        borrower: { select: { id: true, phoneNumber: true, fullName: true, isNpl: true, branchCode: true } },
        application: { select: { id: true, applicationNo: true } },
        repayments: { orderBy: { receivedAt: 'desc' }, select: { id: true } },
        disbursements: { orderBy: { attemptNo: 'desc' } },
        journals: {
          orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
          take: 200,
          include: { lines: { include: { account: { select: { code: true, name: true } } } } },
        },
      },
    });
    const repayments = (
      await Promise.all(row.repayments.map((r) => this.repaymentRecords.find(r.id)))
    ).filter((r): r is RepaymentRecord => r !== null);
    return {
      productName: row.product.name,
      providerName: row.provider.name,
      borrower: row.borrower,
      application: row.application,
      repayments,
      disbursements: row.disbursements.map((d) => ({
        id: d.id,
        attemptNo: d.attemptNo,
        status: d.status,
        amount: toCents(d.amount),
        creditAccount: d.creditAccount,
        cbsReference: d.cbsReference,
        httpStatus: d.httpStatus,
        errorMessage: d.errorMessage,
        resolutionNote: d.resolutionNote,
        createdAt: d.createdAt,
        completedAt: d.completedAt,
      })),
      journals: row.journals.map((j) => ({
        id: j.id,
        journalNo: j.journalNo,
        businessDay: dayFromDate(j.businessDate),
        type: j.type,
        description: j.description,
        total: toCents(j.totalAmount),
        lines: j.lines.map((l) => ({
          code: l.account.code,
          name: l.account.name,
          debit: toCents(l.debit),
          credit: toCents(l.credit),
          memo: l.memo,
        })),
      })),
    };
  }

  async repayments(
    filter: StaffScope & { from: Day; to: Day; channel?: string; status?: string },
    page: number,
    pageSize: number,
  ) {
    const scope = { loan: recordsIn(filter) };
    const where: Prisma.RepaymentWhereInput = {
      valueDate: { gte: dateFromDay(filter.from), lte: dateFromDay(filter.to) },
      ...scope,
      ...(filter.channel ? { channel: filter.channel } : {}),
      ...(filter.status && filter.status !== 'FAILED' ? { status: filter.status } : {}),
    };
    const failedWhere: Prisma.PaymentIntentWhereInput = {
      status: { in: ['FAILED', 'EXPIRED'] },
      createdAt: { gte: dayStart(filter.from), lt: dayStart(filter.to + 1) },
      ...scope,
      ...(filter.channel ? { channel: filter.channel } : {}),
    };
    const showRepayments = filter.status !== 'FAILED';
    const showFailed = !filter.status || filter.status === 'FAILED';
    const upTo = page * pageSize;
    const [repayments, repaymentCount, failed, failedCount, sums] = await Promise.all([
      showRepayments
        ? this.db.repayment.findMany({
            where,
            include: {
              loan: LOAN_SUMMARY,
              paymentIntent: { select: { gatewayReference: true, collectionAccountNo: true } },
            },
            orderBy: { receivedAt: 'desc' },
            take: upTo,
          })
        : Promise.resolve([]),
      showRepayments ? this.db.repayment.count({ where }) : Promise.resolve(0),
      showFailed
        ? this.db.paymentIntent.findMany({
            where: failedWhere,
            include: { loan: LOAN_SUMMARY },
            orderBy: { createdAt: 'desc' },
            take: upTo,
          })
        : Promise.resolve([]),
      showFailed ? this.db.paymentIntent.count({ where: failedWhere }) : Promise.resolve(0),
      this.db.repayment.aggregate({ where: { ...where, status: 'POSTED' }, _sum: { amount: true } }),
    ]);
    const loanOf = (l: (typeof repayments)[number]['loan']) => ({
      id: l.id,
      loanNumber: l.loanNumber,
      borrower: l.borrower,
      providerName: l.provider.name,
    });
    const rows: RepaymentRow[] = [
      ...repayments.map((r) => ({
        id: r.id,
        at: r.receivedAt,
        reference: r.externalReference ?? r.paymentIntent?.gatewayReference ?? null,
        receiptNo: r.receiptNo,
        valueDay: dayFromDate(r.valueDate),
        loan: loanOf(r.loan),
        channel: r.channel,
        creditAccount: r.paymentIntent?.collectionAccountNo ?? r.loan.provider.collectionAccountNo,
        amount: toCents(r.amount),
        portions: {
          principal: toCents(r.principalPortion),
          interest: toCents(r.interestPortion),
          fee: toCents(r.feePortion),
          penalty: toCents(r.penaltyPortion),
          tax: toCents(r.taxPortion),
          excess: toCents(r.excessPortion),
        },
        status: r.status,
        note: null,
      })),
      ...failed.map((p) => ({
        id: p.id,
        at: p.createdAt,
        reference: p.gatewayReference,
        receiptNo: null,
        valueDay: dayFromInstant(p.createdAt),
        loan: loanOf(p.loan),
        channel: p.channel,
        creditAccount: p.collectionAccountNo ?? p.loan.provider.collectionAccountNo,
        amount: toCents(p.amount),
        portions: null,
        status: 'FAILED',
        note: p.status === 'EXPIRED' ? 'Not confirmed by the wallet in time' : p.failureReason,
      })),
    ]
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .slice((page - 1) * pageSize, upTo);
    return { rows, repaymentCount, failedCount, posted: toCents(sums._sum.amount) };
  }

  async dueOn(day: Day) {
    const due = await this.db.loanInstallment.findMany({
      where: { dueDate: dateFromDay(day), loan: { status: 'ACTIVE' } },
      include: {
        loan: {
          select: { id: true, loanNumber: true, providerId: true, borrower: { select: { phoneNumber: true } } },
        },
      },
      take: 5000,
    });
    return due
      .map((i) => ({
        loanId: i.loan.id,
        loanNumber: i.loan.loanNumber,
        phone: i.loan.borrower.phoneNumber,
        providerId: i.loan.providerId,
        due: toCents(i.principalDue) - toCents(i.principalPaid),
      }))
      .filter((i) => i.due > 0);
  }
}
