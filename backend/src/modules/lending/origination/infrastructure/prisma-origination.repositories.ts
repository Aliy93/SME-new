import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { phoneSearchTerm } from '#modules/lending/domain/format.js';
import { centsToDecimal, toCents, type Cents } from '#modules/lending/domain/money.js';
import { OPEN_APPLICATION_STATUSES } from '#modules/lending/domain/types.js';
import type { StaffScope } from '#modules/lending/kernel/application/staff-access.js';
import { recordsIn } from '#modules/lending/kernel/infrastructure/staff-scope.where.js';
import type {
  ApplicationRecord,
  ApplicationRepository,
} from '../application/ports/application.repository.js';
import type {
  AttemptOutcome,
  DisbursementAttemptRecord,
  DisbursementAttemptRepository,
} from '../application/ports/disbursement-attempt.repository.js';
import type { OriginationQueries } from '../application/ports/origination-queries.port.js';

type AppRow = Prisma.LoanApplicationGetPayload<object>;

const toApplication = (r: AppRow): ApplicationRecord => ({
  id: r.id,
  applicationNo: r.applicationNo,
  borrowerId: r.borrowerId,
  providerId: r.providerId,
  productId: r.productId,
  requestedAmount: toCents(r.requestedAmount),
  approvedAmount: r.approvedAmount === null ? null : toCents(r.approvedAmount),
  score: r.score,
  eligibleAmount: r.eligibleAmount === null ? null : toCents(r.eligibleAmount),
  disbursementAccount: r.disbursementAccount,
  status: r.status,
  reviewNote: r.reviewNote,
  reviewedById: r.reviewedById,
  reviewedByName: r.reviewedByName,
  reviewedAt: r.reviewedAt,
  loanId: r.loanId,
  documentSnapshot: r.documentSnapshot,
  agreedTerms: r.agreedTerms,
  createdAt: r.createdAt,
});

@Injectable()
export class PrismaApplicationRepository implements ApplicationRepository {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  async find(id: string): Promise<ApplicationRecord | null> {
    const row = await this.db.loanApplication.findUnique({ where: { id } });
    return row ? toApplication(row) : null;
  }

  async create(a: {
    applicationNo: string;
    borrowerId: string;
    providerId: string;
    productId: string;
    requestedAmount: Cents;
    score: number | null;
    eligibleAmount: Cents;
    disbursementAccount: string;
    documentSnapshot: string;
    agreedTerms: string;
    status: 'SUBMITTED' | 'AWAITING_DOCUMENTS';
  }): Promise<ApplicationRecord> {
    const row = await this.db.loanApplication.create({
      data: {
        ...a,
        requestedAmount: centsToDecimal(a.requestedAmount),
        eligibleAmount: centsToDecimal(a.eligibleAmount),
      },
    });
    return toApplication(row);
  }

  async recordReview(
    id: string,
    review: { reviewerId: string; reviewerName: string; note: string | null; documentSnapshot: string },
  ): Promise<void> {
    await this.db.loanApplication.update({
      where: { id },
      data: {
        reviewNote: review.note,
        reviewedById: review.reviewerId,
        reviewedByName: review.reviewerName,
        reviewedAt: new Date(),
        documentSnapshot: review.documentSnapshot,
      },
    });
  }

  async markApproved(id: string, amount: Cents, loanId: string): Promise<void> {
    await this.db.loanApplication.update({
      where: { id },
      data: { status: 'APPROVED', approvedAmount: centsToDecimal(amount), loanId },
    });
  }

  async setStatus(id: string, status: 'DISBURSED' | 'FAILED'): Promise<void> {
    await this.db.loanApplication.update({ where: { id }, data: { status } });
  }

  async rejectIfOpen(id: string, review: { reviewerId: string; reviewerName: string; reason: string }) {
    const claim = await this.db.loanApplication.updateMany({
      where: { id, status: { in: [...OPEN_APPLICATION_STATUSES] } },
      data: {
        status: 'REJECTED',
        reviewNote: review.reason,
        reviewedById: review.reviewerId,
        reviewedByName: review.reviewerName,
        reviewedAt: new Date(),
      },
    });
    return claim.count === 1;
  }

  async cancelIfOpen(id: string, borrowerId: string): Promise<boolean> {
    const claim = await this.db.loanApplication.updateMany({
      where: { id, borrowerId, status: { in: [...OPEN_APPLICATION_STATUSES] } },
      data: { status: 'CANCELLED' },
    });
    return claim.count === 1;
  }

  async hasAcceptedTerms(borrowerId: string, termsId: string): Promise<boolean> {
    const row = await this.db.termsAcceptance.findUnique({
      where: { borrowerId_termsId: { borrowerId, termsId } },
      select: { termsId: true },
    });
    return row !== null;
  }

  async waiting(filter: { borrowerId?: string; take: number }): Promise<ApplicationRecord[]> {
    const rows = await this.db.loanApplication.findMany({
      where: { status: 'AWAITING_DOCUMENTS', ...(filter.borrowerId ? { borrowerId: filter.borrowerId } : {}) },
      orderBy: { createdAt: 'asc' },
      take: filter.take,
    });
    return rows.map(toApplication);
  }

  async moveOn(id: string, documentSnapshot: string): Promise<boolean> {
    const claim = await this.db.loanApplication.updateMany({
      where: { id, status: 'AWAITING_DOCUMENTS' },
      data: { status: 'SUBMITTED', documentSnapshot },
    });
    return claim.count === 1;
  }

  async lapse(id: string, reason: string): Promise<boolean> {
    const claim = await this.db.loanApplication.updateMany({
      where: { id, status: 'AWAITING_DOCUMENTS' },
      data: { status: 'LAPSED', reviewNote: reason.slice(0, 2000), reviewedAt: new Date() },
    });
    return claim.count === 1;
  }

  async acceptTerms(borrowerId: string, termsId: string): Promise<void> {
    await this.db.termsAcceptance.upsert({
      where: { borrowerId_termsId: { borrowerId, termsId } },
      create: { borrowerId, termsId },
      update: {},
    });
  }
}

type AttemptRow = Prisma.DisbursementAttemptGetPayload<object>;

const toAttempt = (r: AttemptRow): DisbursementAttemptRecord => ({
  id: r.id,
  loanId: r.loanId,
  attemptNo: r.attemptNo,
  status: r.status,
  requestId: r.requestId,
  creditAccount: r.creditAccount,
  amount: toCents(r.amount),
  providerCode: r.providerCode,
  cbsReference: r.cbsReference,
  httpStatus: r.httpStatus,
  responseBody: r.responseBody,
  errorMessage: r.errorMessage,
  createdAt: r.createdAt,
  completedAt: r.completedAt,
});

@Injectable()
export class PrismaDisbursementAttemptRepository implements DisbursementAttemptRepository {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  async create(a: {
    loanId: string;
    attemptNo: number;
    requestId: string;
    creditAccount: string;
    amount: Cents;
    providerCode: string;
  }): Promise<DisbursementAttemptRecord> {
    const row = await this.db.disbursementAttempt.create({
      data: { ...a, status: 'PENDING', amount: centsToDecimal(a.amount) },
    });
    return toAttempt(row);
  }

  async find(id: string): Promise<DisbursementAttemptRecord | null> {
    const row = await this.db.disbursementAttempt.findUnique({ where: { id } });
    return row ? toAttempt(row) : null;
  }

  async latestPending(loanId: string): Promise<DisbursementAttemptRecord | null> {
    const row = await this.db.disbursementAttempt.findFirst({
      where: { loanId, status: 'PENDING' },
      orderBy: { attemptNo: 'desc' },
    });
    return row ? toAttempt(row) : null;
  }

  async confirmed(loanId: string): Promise<DisbursementAttemptRecord | null> {
    const row = await this.db.disbursementAttempt.findFirst({
      where: { loanId, status: 'SUCCEEDED' },
      orderBy: { attemptNo: 'desc' },
    });
    return row ? toAttempt(row) : null;
  }

  async markReversed(
    id: string,
    input: { reference: string; note: string; resolvedById: string | null },
  ): Promise<void> {
    await this.db.disbursementAttempt.update({
      where: { id },
      data: {
        status: 'REVERSED',
        returnReference: input.reference.slice(0, 100),
        returnedAt: new Date(),
        resolutionNote: input.note.slice(0, 1000),
        resolvedById: input.resolvedById,
      },
    });
  }

  async claim(id: string): Promise<boolean> {
    const claim = await this.db.disbursementAttempt.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: 'SENT' },
    });
    return claim.count === 1;
  }

  async complete(id: string, status: 'SUCCEEDED' | 'FAILED', o: AttemptOutcome, resolvedById: string | null) {
    const current = await this.db.disbursementAttempt.findUniqueOrThrow({ where: { id } });
    await this.db.disbursementAttempt.update({
      where: { id },
      data: {
        status,
        cbsReference: o.reference ?? current.cbsReference,
        httpStatus: o.httpStatus ?? current.httpStatus,
        responseBody: o.responseBody?.slice(0, 4000) ?? current.responseBody,
        ...(status === 'FAILED'
          ? { errorMessage: o.errorMessage?.slice(0, 1000) ?? current.errorMessage }
          : {}),
        resolvedById,
        resolutionNote: o.note ?? null,
        completedAt: new Date(),
      },
    });
  }

  async markUnknown(id: string, o: AttemptOutcome): Promise<void> {
    await this.db.disbursementAttempt.update({
      where: { id },
      data: {
        status: 'UNKNOWN',
        ...(o.reference !== undefined ? { cbsReference: o.reference } : {}),
        httpStatus: o.httpStatus ?? null,
        responseBody: o.responseBody ?? null,
        errorMessage: o.errorMessage?.slice(0, 1000) ?? null,
      },
    });
  }

  async markUnconfirmed(id: string, o: AttemptOutcome): Promise<void> {
    await this.db.disbursementAttempt.update({
      where: { id },
      data: {
        status: 'UNCONFIRMED',
        ...(o.reference !== undefined ? { cbsReference: o.reference } : {}),
        httpStatus: o.httpStatus ?? null,
        responseBody: o.responseBody?.slice(0, 4000) ?? null,
        errorMessage: o.errorMessage?.slice(0, 1000) ?? null,
        completedAt: new Date(),
      },
    });
  }

  async staleSent(before: Date, limit: number): Promise<DisbursementAttemptRecord[]> {
    const rows = await this.db.disbursementAttempt.findMany({
      where: { status: 'SENT', updatedAt: { lt: before } },
      orderBy: { updatedAt: 'asc' },
      take: limit,
    });
    return rows.map(toAttempt);
  }

  async staleSentToUnknown(before: Date, message: string): Promise<number> {
    const result = await this.db.disbursementAttempt.updateMany({
      where: { status: 'SENT', updatedAt: { lt: before } },
      data: { status: 'UNKNOWN', errorMessage: message },
    });
    return result.count;
  }

  async queuedLoanIds(limit: number): Promise<string[]> {
    const rows = await this.db.disbursementAttempt.findMany({
      where: { status: 'PENDING', loan: { status: 'PENDING_DISBURSEMENT' } },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { loanId: true },
    });
    return rows.map((r) => r.loanId);
  }

  async page(filter: StaffScope & { status?: string }, page: number, pageSize: number) {
    const scope = { loan: recordsIn(filter) };
    const where = { ...scope, ...(filter.status ? { status: filter.status } : {}) };
    const [rows, total, counts] = await Promise.all([
      this.db.disbursementAttempt.findMany({
        where,
        include: {
          loan: {
            select: {
              id: true,
              loanNumber: true,
              status: true,
              maturityDate: true,
              borrower: { select: { fullName: true, phoneNumber: true } },
              provider: { select: { name: true, fundingAccountNo: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.disbursementAttempt.count({ where }),
      this.db.disbursementAttempt.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
    ]);
    return {
      total,
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      rows: rows.map((r) => ({ ...toAttempt(r), loan: r.loan })),
    };
  }
}

@Injectable()
export class PrismaOriginationQueries implements OriginationQueries {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  async openLoans(borrowerId: string) {
    const rows = await this.db.loan.findMany({
      where: { borrowerId, status: { in: ['PENDING_DISBURSEMENT', 'ACTIVE'] } },
      select: {
        productId: true,
        providerId: true,
        principalAmount: true,
        principalOutstanding: true,
        status: true,
        product: { select: { name: true, allowConcurrentLoans: true } },
      },
    });
    return rows.map((l) => ({
      productId: l.productId,
      providerId: l.providerId,
      status: l.status,
      principalAmount: toCents(l.principalAmount),
      principalOutstanding: toCents(l.principalOutstanding),
      productName: l.product.name,
      allowConcurrentLoans: l.product.allowConcurrentLoans,
    }));
  }

  async pendingApplications(borrowerId: string, excludeApplicationId?: string) {
    const rows = await this.db.loanApplication.findMany({
      where: {
        borrowerId,
        status: { in: [...OPEN_APPLICATION_STATUSES] },
        ...(excludeApplicationId ? { id: { not: excludeApplicationId } } : {}),
      },
      select: { productId: true, providerId: true, requestedAmount: true, status: true, product: { select: { name: true } } },
    });
    return rows.map(({ product, ...a }) => ({
      ...a,
      requestedAmount: toCents(a.requestedAmount),
      productName: product.name,
    }));
  }

  writtenOffLoans(borrowerId: string): Promise<number> {
    return this.db.loan.count({ where: { borrowerId, status: 'WRITTEN_OFF' } });
  }

  loanHistory(borrowerId: string) {
    return this.db.loan.findMany({
      where: { borrowerId },
      select: { status: true, repaymentBehavior: true, maxDaysPastDue: true },
    });
  }

  async dataRows(phoneNumbers: readonly string[], providerId: string): Promise<string[]> {
    if (!phoneNumbers.length) return [];
    const rows = await this.db.borrowerDataRow.findMany({
      where: { borrowerKey: { in: [...phoneNumbers] }, config: { providerId } },
      orderBy: { updatedAt: 'asc' },
      select: { data: true },
    });
    return rows.map((r) => r.data);
  }

  async applications(
    filter: StaffScope & { status?: string; search?: string; borrowerId?: string },
    page: number,
    pageSize: number,
  ) {
    const where: Prisma.LoanApplicationWhereInput = {
      ...recordsIn(filter),
      ...(filter.borrowerId ? { borrowerId: filter.borrowerId } : {}),
      ...(filter.status ? { status: filter.status } : {}),
    };
    const q = filter.search?.trim();
    if (q) {
      where.OR = [
        { applicationNo: { contains: q } },
        { borrower: { phoneNumber: { contains: phoneSearchTerm(q) ?? q } } },
        { borrower: { fullName: { contains: q } } },
      ];
    }
    const [rows, total] = await Promise.all([
      this.db.loanApplication.findMany({
        where,
        include: {
          borrower: { select: { id: true, fullName: true, phoneNumber: true, isNpl: true } },
          product: { select: { id: true, name: true, requiresReview: true } },
          provider: { select: { name: true } },
        },
        // What still waits comes oldest first.
        orderBy: { createdAt: filter.status === 'SUBMITTED' || filter.status === 'AWAITING_DOCUMENTS' ? 'asc' : 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.loanApplication.count({ where }),
    ]);
    return {
      total,
      rows: rows.map((a) => ({
        id: a.id,
        applicationNo: a.applicationNo,
        status: a.status,
        requestedAmount: toCents(a.requestedAmount),
        approvedAmount: a.approvedAmount === null ? null : toCents(a.approvedAmount),
        score: a.score,
        createdAt: a.createdAt,
        borrower: a.borrower,
        product: a.product,
        providerName: a.provider.name,
      })),
    };
  }

  async applicationContext(application: ApplicationRecord) {
    const row = await this.db.loanApplication.findUniqueOrThrow({
      where: { id: application.id },
      include: {
        borrower: { select: { id: true, fullName: true, phoneNumber: true, status: true, isNpl: true } },
        product: { select: { name: true, requiredDocuments: true, requiresReview: true } },
        provider: { select: { name: true } },
        documents: { orderBy: { uploadedAt: 'asc' } },
        answers: true,
      },
    });
    return {
      borrower: row.borrower,
      productName: row.product.name,
      requiresReview: row.product.requiresReview,
      providerName: row.provider.name,
      legacyRequiredDocuments: row.product.requiredDocuments,
      legacyDocuments: row.documents.map((d) => ({
        id: d.id,
        documentKey: d.documentKey,
        fileName: d.fileName,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        uploadedAt: d.uploadedAt,
      })),
      answers: row.answers.map((a) => ({ documentKey: a.documentKey, value: a.value })),
    };
  }

  async legacyDocument(id: string) {
    const d = await this.db.applicationDocument.findUnique({ where: { id } });
    return d
      ? {
          id: d.id,
          applicationId: d.applicationId,
          documentKey: d.documentKey,
          fileName: d.fileName,
          mimeType: d.mimeType,
          sizeBytes: d.sizeBytes,
          uploadedAt: d.uploadedAt,
          storageName: d.storageName,
        }
      : null;
  }
}
