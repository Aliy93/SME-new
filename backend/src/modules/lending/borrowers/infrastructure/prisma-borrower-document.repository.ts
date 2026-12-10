import { Injectable } from '@nestjs/common';
import type { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { dateFromDay, dayFromDate, type Day } from '#modules/lending/domain/business-date.js';
import { phoneSearchTerm } from '#modules/lending/domain/format.js';
import { toCents } from '#modules/lending/domain/money.js';
import { borrowersIn } from '#modules/lending/kernel/infrastructure/staff-scope.where.js';
import type {
  BorrowerDocumentRepository,
  NewDocumentVersion,
  QueueDocument,
  ReviewQueueFilter,
  StoredDocument,
  WaitingLoan,
} from '../application/ports/borrower-document.repository.js';
import {
  documentKind,
  LIVE_STATUSES,
  type DocumentVersion,
  type RequiredDocumentType,
} from '../domain/document-checklist.js';

const TYPE_SELECT = {
  id: true,
  scope: true,
  providerId: true,
  name: true,
  description: true,
  kind: true,
  requiresExpiry: true,
  askAboveAmount: true,
  status: true,
  provider: { select: { name: true } },
} satisfies Prisma.DocumentTypeSelect;

type TypeRow = Prisma.DocumentTypeGetPayload<{ select: typeof TYPE_SELECT }>;

const toRequired = (row: TypeRow): RequiredDocumentType => ({
  id: row.id,
  scope: row.scope,
  providerId: row.providerId,
  providerName: row.provider?.name ?? null,
  name: row.name,
  description: row.description,
  kind: documentKind(row.kind),
  requiresExpiry: row.requiresExpiry,
  askAboveAmount: row.askAboveAmount === null ? null : toCents(row.askAboveAmount),
});

type DocRow = Prisma.BorrowerDocumentGetPayload<object>;

const toStored = (r: DocRow): StoredDocument => ({
  id: r.id,
  borrowerId: r.borrowerId,
  documentTypeId: r.documentTypeId,
  providerId: r.providerId,
  version: r.version,
  status: r.status,
  fileName: r.fileName,
  mimeType: r.mimeType,
  sizeBytes: r.sizeBytes,
  sha256: r.sha256,
  storageName: r.storageName,
  value: r.value,
  expiresDay: r.expiresOn ? dayFromDate(r.expiresOn) : null,
  submittedAt: r.submittedAt,
  reviewedByName: r.reviewedByName,
  reviewedAt: r.reviewedAt,
  reviewNote: r.reviewNote,
});

const QUEUE_INCLUDE = {
  borrower: { select: { id: true, fullName: true, phoneNumber: true } },
  documentType: { select: { name: true, provider: { select: { name: true } } } },
} satisfies Prisma.BorrowerDocumentInclude;

@Injectable()
export class PrismaBorrowerDocumentRepository implements BorrowerDocumentRepository {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  async activeTypes(filter: { scope?: 'GLOBAL'; ids?: readonly string[] }): Promise<RequiredDocumentType[]> {
    if (filter.ids && filter.ids.length === 0) return [];
    const rows = await this.db.documentType.findMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        ...(filter.scope ? { scope: filter.scope } : {}),
        ...(filter.ids ? { id: { in: [...filter.ids] } } : {}),
      },
      select: TYPE_SELECT,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return rows.map(toRequired);
  }

  async type(id: string) {
    const row = await this.db.documentType.findUnique({ where: { id }, select: TYPE_SELECT });
    return row ? { ...toRequired(row), status: row.status } : null;
  }

  async liveVersions(borrowerId: string, typeIds: readonly string[]): Promise<DocumentVersion[]> {
    if (typeIds.length === 0) return [];
    const rows = await this.db.borrowerDocument.findMany({
      where: { borrowerId, documentTypeId: { in: [...typeIds] }, status: { in: [...LIVE_STATUSES] } },
    });
    return rows.map(toStored);
  }

  async pendingCount(borrowerId: string): Promise<number> {
    return this.db.borrowerDocument.count({ where: { borrowerId, status: 'PENDING' } });
  }

  async approvedNamesSince(borrowerId: string, since: Date): Promise<string[]> {
    const rows = await this.db.borrowerDocument.findMany({
      where: { borrowerId, status: 'APPROVED', reviewedAt: { gte: since } },
      select: { documentType: { select: { name: true } } },
      orderBy: { reviewedAt: 'asc' },
    });
    return [...new Set(rows.map((r) => r.documentType.name))];
  }

  async hasWaitingApplication(borrowerId: string): Promise<boolean> {
    return (await this.db.loanApplication.count({ where: { borrowerId, status: 'AWAITING_DOCUMENTS' } })) > 0;
  }

  async lastMessageAt(recipient: string, template: string): Promise<Date | null> {
    const row = await this.db.notificationLog.findFirst({
      where: { recipient, template },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    return row?.createdAt ?? null;
  }

  async sentTypeIds(borrowerId: string): Promise<string[]> {
    const rows = await this.db.borrowerDocument.findMany({
      where: { borrowerId, status: { in: [...LIVE_STATUSES] } },
      select: { documentTypeId: true },
      distinct: ['documentTypeId'],
    });
    return rows.map((r) => r.documentTypeId);
  }

  async current(borrowerId: string, typeId: string) {
    const rows = await this.db.borrowerDocument.findMany({
      where: { borrowerId, documentTypeId: typeId, status: { in: ['PENDING', 'APPROVED'] } },
      select: { status: true, sha256: true, value: true, expiresOn: true },
    });
    return rows.map((r) => ({
      status: r.status,
      sha256: r.sha256,
      value: r.value,
      expiresDay: r.expiresOn ? dayFromDate(r.expiresOn) : null,
    }));
  }

  async lastVersion(borrowerId: string, typeId: string): Promise<number> {
    const last = await this.db.borrowerDocument.findFirst({
      where: { borrowerId, documentTypeId: typeId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    return last?.version ?? 0;
  }

  async withdrawPending(borrowerId: string, typeId: string): Promise<number> {
    const result = await this.db.borrowerDocument.updateMany({
      where: { borrowerId, documentTypeId: typeId, status: 'PENDING' },
      data: { status: 'WITHDRAWN' },
    });
    return result.count;
  }

  async insert(v: NewDocumentVersion) {
    const { expiresDay, ...rest } = v;
    const created = await this.db.borrowerDocument.create({
      data: { ...rest, status: 'PENDING', expiresOn: expiresDay === null ? null : dateFromDay(expiresDay) },
      select: { id: true, version: true },
    });
    return created;
  }

  async find(id: string) {
    const row = await this.db.borrowerDocument.findUnique({
      where: { id },
      include: {
        documentType: { select: { name: true, requiresExpiry: true } },
        borrower: { select: { phoneNumber: true } },
      },
    });
    return row
      ? {
          ...toStored(row),
          typeName: row.documentType.name,
          requiresExpiry: row.documentType.requiresExpiry,
          borrowerPhone: row.borrower.phoneNumber,
        }
      : null;
  }

  async decide(
    id: string,
    d: { status: 'APPROVED' | 'REJECTED'; reviewerId: string; reviewerName: string; note: string | null; expiresDay: Day | null },
  ): Promise<boolean> {
    const claim = await this.db.borrowerDocument.updateMany({
      where: { id, status: 'PENDING' },
      data: {
        status: d.status,
        reviewedById: d.reviewerId,
        reviewedByName: d.reviewerName,
        reviewedAt: new Date(),
        reviewNote: d.note,
        expiresOn: d.expiresDay === null ? null : dateFromDay(d.expiresDay),
      },
    });
    return claim.count === 1;
  }

  async status(id: string): Promise<string | null> {
    const row = await this.db.borrowerDocument.findUnique({ where: { id }, select: { status: true } });
    return row?.status ?? null;
  }

  async supersedeApproved(borrowerId: string, typeId: string, exceptId: string): Promise<number> {
    const result = await this.db.borrowerDocument.updateMany({
      where: { borrowerId, documentTypeId: typeId, status: 'APPROVED', NOT: { id: exceptId } },
      data: { status: 'SUPERSEDED' },
    });
    return result.count;
  }

  async history(borrowerId: string, typeId: string): Promise<StoredDocument[]> {
    const rows = await this.db.borrowerDocument.findMany({
      where: { borrowerId, documentTypeId: typeId },
      orderBy: { version: 'desc' },
    });
    return rows.map(toStored);
  }

  async sameFileElsewhere(sha256: string, borrowerId: string) {
    const rows = await this.db.borrowerDocument.findMany({
      where: { sha256, NOT: { borrowerId } },
      select: {
        id: true,
        borrower: { select: { id: true, fullName: true, phoneNumber: true, branchCode: true } },
        documentType: { select: { name: true } },
      },
      take: 10,
    });
    return rows.map(({ id, borrower: { branchCode, ...borrower }, documentType }) => ({
      id,
      borrower,
      branchCode,
      typeName: documentType.name,
    }));
  }

  async askedForByAProduct(typeId: string, providerId: string): Promise<boolean> {
    const count = await this.db.loanProduct.count({
      where: { providerId, status: 'ACTIVE', deletedAt: null, documentTypeIds: { contains: `"${typeId}"` } },
    });
    return count > 0;
  }

  async knownToProvider(borrowerId: string, providerId: string): Promise<boolean> {
    const [applications, documents] = await Promise.all([
      this.db.loanApplication.count({ where: { borrowerId, providerId } }),
      this.db.borrowerDocument.count({ where: { borrowerId, providerId } }),
    ]);
    return applications + documents > 0;
  }

  /** Each borrower's oldest application waiting for their documents. */
  private async waitingLoans(borrowerIds: readonly string[]): Promise<Map<string, WaitingLoan>> {
    if (!borrowerIds.length) return new Map();
    const rows = await this.db.loanApplication.findMany({
      where: { borrowerId: { in: [...new Set(borrowerIds)] }, status: 'AWAITING_DOCUMENTS' },
      select: { borrowerId: true, applicationNo: true, requestedAmount: true, product: { select: { name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const out = new Map<string, WaitingLoan>();
    for (const r of rows) {
      if (!out.has(r.borrowerId)) {
        out.set(r.borrowerId, {
          applicationNo: r.applicationNo,
          amount: toCents(r.requestedAmount),
          productName: r.product.name,
        });
      }
    }
    return out;
  }

  private withSiblings = async (rows: Array<Prisma.BorrowerDocumentGetPayload<{ include: typeof QUEUE_INCLUDE }>>): Promise<QueueDocument[]> => {
    const [approved, waiting] = await Promise.all([
      rows.length
        ? this.db.borrowerDocument.findMany({
            where: {
              status: 'APPROVED',
              OR: rows.map((d) => ({ borrowerId: d.borrowerId, documentTypeId: d.documentTypeId })),
            },
            select: { id: true, borrowerId: true, documentTypeId: true },
          })
        : Promise.resolve([]),
      this.waitingLoans(rows.map((r) => r.borrowerId)),
    ]);
    return rows.map((r) => ({
      ...toStored(r),
      borrower: r.borrower,
      typeName: r.documentType.name,
      providerName: r.documentType.provider?.name ?? null,
      replacesApproved: approved.some(
        (a) => a.borrowerId === r.borrowerId && a.documentTypeId === r.documentTypeId && a.id !== r.id,
      ),
      loanWaiting: waiting.get(r.borrowerId) ?? null,
    }));
  };

  async queue(filter: ReviewQueueFilter, page: number, pageSize: number) {
    const status = filter.status ?? 'PENDING';
    const where: Prisma.BorrowerDocumentWhereInput = {
      ...(filter.providerId
        ? { providerId: filter.providerId }
        : filter.owner === 'bank'
          ? { providerId: null }
          : filter.owner === 'providers'
            ? { providerId: { not: null } }
            : {}),
      ...(status !== 'ALL' ? { status } : {}),
      ...(filter.sentBefore ? { submittedAt: { lt: filter.sentBefore } } : {}),
    };
    const q = filter.search?.trim();
    where.borrower = {
      ...borrowersIn(filter),
      ...(q ? { OR: [{ phoneNumber: { contains: phoneSearchTerm(q) ?? q } }, { fullName: { contains: q } }] } : {}),
      ...(filter.loanWaiting ? { applications: { some: { status: 'AWAITING_DOCUMENTS' } } } : {}),
    };
    const oldestFirst = status === 'PENDING';
    const [borrowerPage, totalBorrowers] = await Promise.all([
      this.db.borrowerDocument.groupBy({
        by: ['borrowerId'],
        where,
        orderBy: [
          oldestFirst ? { _min: { submittedAt: 'asc' } } : { _max: { submittedAt: 'desc' } },
          { borrowerId: 'asc' },
        ],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.db.borrower.count({ where: { documents: { some: where } } }),
    ]);
    const rows = borrowerPage.length
      ? await this.db.borrowerDocument.findMany({
          where: { ...where, borrowerId: { in: borrowerPage.map((b) => b.borrowerId) } },
          include: QUEUE_INCLUDE,
          orderBy: [{ submittedAt: oldestFirst ? 'asc' : 'desc' }, { documentType: { name: 'asc' } }],
        })
      : [];
    const order = new Map(borrowerPage.map((b, i) => [b.borrowerId, i]));
    rows.sort((a, b) => (order.get(a.borrowerId) ?? 0) - (order.get(b.borrowerId) ?? 0));
    return { documents: await this.withSiblings(rows), totalBorrowers };
  }

  async ofBorrower(borrowerId: string, providerScope: string | null): Promise<QueueDocument[]> {
    const rows = await this.db.borrowerDocument.findMany({
      where: {
        borrowerId,
        status: { in: [...LIVE_STATUSES] },
        ...(providerScope ? { OR: [{ providerId: providerScope }, { providerId: null }] } : {}),
      },
      include: QUEUE_INCLUDE,
      orderBy: [{ documentTypeId: 'asc' }, { version: 'desc' }],
    });
    return this.withSiblings(rows);
  }

  async expiringOn(day: Day) {
    const rows = await this.db.borrowerDocument.findMany({
      where: {
        status: 'APPROVED',
        expiresOn: dateFromDay(day),
        documentType: { status: 'ACTIVE' },
        borrower: { status: 'ACTIVE' },
      },
      select: {
        borrowerId: true,
        documentTypeId: true,
        providerId: true,
        expiresOn: true,
        documentType: { select: { name: true } },
        borrower: { select: { phoneNumber: true } },
      },
      take: 5000,
    });
    const out: Array<{ borrowerId: string; providerId: string | null; typeName: string; phoneNumber: string; expiresDay: Day }> = [];
    for (const r of rows) {
      const renewal = await this.db.borrowerDocument.count({
        where: { borrowerId: r.borrowerId, documentTypeId: r.documentTypeId, status: 'PENDING' },
      });
      if (renewal > 0) continue;
      out.push({
        borrowerId: r.borrowerId,
        providerId: r.providerId,
        typeName: r.documentType.name,
        phoneNumber: r.borrower.phoneNumber,
        expiresDay: dayFromDate(r.expiresOn!),
      });
    }
    return out;
  }
}
