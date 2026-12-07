import { Injectable } from '@nestjs/common';
import { Prisma } from '#generated/prisma/client.js';
import { PrismaService } from '#core/infrastructure/prisma/prisma.service.js';
import { addDays, dateFromDay, dayFromDate, type Day } from '#modules/lending/domain/business-date.js';
import { isEthiopianMobile } from '#modules/lending/domain/format.js';
import type {
  AudienceQuery,
  CampaignDetails,
  CampaignRecord,
  CampaignRepository,
  ClaimedRecipient,
  RecipientRow,
} from '../application/ports/campaign.repository.js';
import {
  parseAudience,
  RECIPIENT_STATUSES,
  type CampaignPurpose,
  type CampaignStatus,
  type RecipientStatus,
} from '../domain/campaign.js';

const INCLUDE = { provider: { select: { name: true } } } as const;
type Row = Prisma.SmsCampaignGetPayload<{ include: typeof INCLUDE }>;

/** Loans that were ever paid out. */
const BOOKED = ['ACTIVE', 'PAID_OFF', 'WRITTEN_OFF'];
const CHUNK = 500;

const noCounts = (): Record<RecipientStatus, number> =>
  Object.fromEntries(RECIPIENT_STATUSES.map((s) => [s, 0])) as Record<RecipientStatus, number>;

const toData = (d: CampaignDetails) => ({
  name: d.name,
  purpose: d.purpose,
  providerId: d.providerId,
  audience: JSON.stringify(d.audience),
  bodyEn: d.bodyEn,
  bodyAm: d.bodyAm,
  startOn: dateFromDay(d.startDay),
});

/** The group as a query. Blocked and merged borrowers are in none. */
function audienceWhere({ purpose, providerId, audience, today }: AudienceQuery): Prisma.BorrowerWhereInput {
  const own: Prisma.LoanWhereInput = {
    ...(providerId ? { providerId } : {}),
    ...(audience.productId ? { productId: audience.productId } : {}),
  };
  const groups: Record<typeof audience.group, Prisma.BorrowerWhereInput> = {
    // A provider writes to its own borrowers; the platform to all of them.
    ALL: providerId
      ? { OR: [{ loans: { some: own } }, { applications: { some: { providerId } } }] }
      : {},
    NEVER_BORROWED: providerId
      ? {
          applications: { some: { providerId } },
          loans: { none: { providerId, status: { in: BOOKED } } },
        }
      : { loans: { none: { status: { in: BOOKED } } } },
    OPEN_LOAN: { loans: { some: { ...own, status: 'ACTIVE' } } },
    DUE_SOON: {
      loans: {
        some: {
          ...own,
          status: 'ACTIVE',
          installments: {
            some: {
              settledAt: null,
              dueDate: { gte: dateFromDay(today), lte: dateFromDay(addDays(today, audience.days ?? 7)) },
            },
          },
        },
      },
    },
    OVERDUE: { loans: { some: { ...own, status: 'ACTIVE', daysPastDue: { gte: Math.max(1, audience.days ?? 1) } } } },
    PAID_OFF: {
      loans: { some: { ...own, status: 'PAID_OFF' } },
      NOT: { loans: { some: { status: 'ACTIVE' } } },
    },
  };
  return {
    AND: [
      { status: 'ACTIVE', mergedIntoId: null, phoneNumber: { startsWith: '251' } },
      // Nobody seriously overdue is offered another loan, nor anyone who defaulted:
      // the NPL flag clears once a loan is written off, the default does not.
      purpose === 'OFFER' ? { isNpl: false, loans: { none: { status: 'WRITTEN_OFF' } } } : {},
      groups[audience.group],
    ],
  };
}

@Injectable()
export class PrismaCampaignRepository implements CampaignRepository {
  constructor(private readonly prisma: PrismaService) {}

  private get db() {
    return this.prisma.db;
  }

  create(details: CampaignDetails, by: { id: string; name: string }): Promise<{ id: string }> {
    return this.db.smsCampaign.create({
      data: { ...toData(details), createdById: by.id, createdBy: by.name },
      select: { id: true },
    });
  }

  private async withCounts(rows: Row[]): Promise<CampaignRecord[]> {
    const groups = rows.length
      ? await this.db.smsCampaignRecipient.groupBy({
          by: ['campaignId', 'status'],
          where: { campaignId: { in: rows.map((r) => r.id) } },
          _count: { _all: true },
        })
      : [];
    const counts = new Map(rows.map((r) => [r.id, noCounts()]));
    for (const g of groups) counts.get(g.campaignId)![g.status as RecipientStatus] = g._count._all;
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      purpose: r.purpose as CampaignPurpose,
      providerId: r.providerId,
      providerName: r.provider?.name ?? null,
      audience: parseAudience(r.audience),
      bodyEn: r.bodyEn,
      bodyAm: r.bodyAm,
      startDay: dayFromDate(r.startOn),
      status: r.status as CampaignStatus,
      version: r.version,
      createdById: r.createdById,
      createdBy: r.createdBy,
      approvedBy: r.approvedBy,
      approvedAt: r.approvedAt,
      completedAt: r.completedAt,
      createdAt: r.createdAt,
      counts: counts.get(r.id)!,
    }));
  }

  async find(id: string): Promise<CampaignRecord | null> {
    const row = await this.db.smsCampaign.findUnique({ where: { id }, include: INCLUDE });
    return row ? (await this.withCounts([row]))[0]! : null;
  }

  async page(filter: { providerId: string | null; status?: CampaignStatus }, skip: number, take: number) {
    const where: Prisma.SmsCampaignWhereInput = {
      ...(filter.providerId ? { providerId: filter.providerId } : {}),
      status: filter.status,
    };
    const [rows, total] = await Promise.all([
      this.db.smsCampaign.findMany({ where, include: INCLUDE, orderBy: { createdAt: 'desc' }, skip, take }),
      this.db.smsCampaign.count({ where }),
    ]);
    return { rows: await this.withCounts(rows), total };
  }

  async revise(id: string, version: number, details: CampaignDetails): Promise<boolean> {
    const { count } = await this.db.smsCampaign.updateMany({
      where: { id, version, status: 'DRAFT' },
      data: { ...toData(details), version: { increment: 1 } },
    });
    return count === 1;
  }

  async move(
    id: string,
    from: readonly CampaignStatus[],
    to: CampaignStatus,
    extra: { approvedBy?: string; at?: Date } = {},
  ): Promise<boolean> {
    const { count } = await this.db.smsCampaign.updateMany({
      where: { id, status: { in: [...from] } },
      data: {
        status: to,
        ...(extra.approvedBy ? { approvedBy: extra.approvedBy, approvedAt: extra.at } : {}),
        ...(to === 'COMPLETED' ? { completedAt: extra.at ?? new Date() } : {}),
      },
    });
    return count === 1;
  }

  async count(query: AudienceQuery) {
    const where = audienceWhere(query);
    const [all, optedOut] = await Promise.all([
      this.db.borrower.count({ where }),
      query.purpose === 'OFFER'
        ? this.db.borrower.count({ where: { AND: [where, { offersOptOutAt: { not: null } }] } })
        : Promise.resolve(0),
    ]);
    return { recipients: all - optedOut, optedOut };
  }

  /** The group without those who opted out of offers. */
  private reachable(query: AudienceQuery): Prisma.BorrowerWhereInput {
    return query.purpose === 'OFFER'
      ? { AND: [audienceWhere(query), { offersOptOutAt: null }] }
      : audienceWhere(query);
  }

  sample(query: AudienceQuery, take: number) {
    return this.db.borrower.findMany({
      where: this.reachable(query),
      select: { fullName: true, phoneNumber: true },
      orderBy: { id: 'asc' },
      take,
    });
  }

  async fixRecipients(campaignId: string, query: AudienceQuery): Promise<number> {
    const where = this.reachable(query);
    let after: string | undefined;
    for (;;) {
      const chunk = await this.db.borrower.findMany({
        where: after ? { AND: [where, { id: { gt: after } }] } : where,
        select: { id: true, phoneNumber: true },
        orderBy: { id: 'asc' },
        take: CHUNK,
      });
      if (chunk.length === 0) break;
      after = chunk.at(-1)!.id;
      const reachable = chunk.filter((b) => isEthiopianMobile(b.phoneNumber));
      if (reachable.length) {
        await this.db.smsCampaignRecipient.createMany({
          data: reachable.map((b) => ({ campaignId, borrowerId: b.id, phoneNumber: b.phoneNumber })),
        });
      }
    }
    return this.db.smsCampaignRecipient.count({ where: { campaignId } });
  }

  async recipients(campaignId: string, status: RecipientStatus | undefined, skip: number, take: number) {
    const where = { campaignId, status };
    const [rows, total] = await Promise.all([
      this.db.smsCampaignRecipient.findMany({
        where,
        include: { borrower: { select: { fullName: true } } },
        orderBy: [{ sentAt: 'desc' }, { id: 'asc' }],
        skip,
        take,
      }),
      this.db.smsCampaignRecipient.count({ where }),
    ]);
    return {
      rows: rows.map(
        (r): RecipientRow => ({
          id: r.id,
          borrowerId: r.borrowerId,
          fullName: r.borrower.fullName,
          phoneNumber: r.phoneNumber,
          status: r.status as RecipientStatus,
          error: r.error,
          sentAt: r.sentAt,
        }),
      ),
      total,
    };
  }

  async sending(today: Day) {
    const rows = await this.db.smsCampaign.findMany({
      where: { status: 'SENDING', startOn: { lte: dateFromDay(today) } },
      include: INCLUDE,
      orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((r) => ({
      id: r.id,
      purpose: r.purpose as CampaignPurpose,
      bodyEn: r.bodyEn,
      bodyAm: r.bodyAm,
      providerId: r.providerId,
      lender: r.provider?.name ?? '',
    }));
  }

  async statusOf(id: string): Promise<CampaignStatus | null> {
    const row = await this.db.smsCampaign.findUnique({ where: { id }, select: { status: true } });
    return (row?.status as CampaignStatus | undefined) ?? null;
  }

  /**
   * One statement takes the rows and marks them, skipping what another process
   * is taking at the same moment: nobody is handed to two senders.
   */
  async claim(campaignId: string, take: number): Promise<ClaimedRecipient[]> {
    const taken = await this.db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      WITH next AS (
        SELECT TOP (${take}) [id], [status], [claimedAt]
        FROM [dbo].[SmsCampaignRecipient] WITH (UPDLOCK, READPAST, ROWLOCK)
        WHERE [campaignId] = ${campaignId} AND [status] = N'QUEUED'
        ORDER BY [id]
      )
      UPDATE next SET [status] = N'SENDING', [claimedAt] = SYSUTCDATETIME()
      OUTPUT inserted.[id] AS id;`);
    if (taken.length === 0) return [];
    const rows = await this.db.smsCampaignRecipient.findMany({
      where: { id: { in: taken.map((t) => t.id) } },
      include: {
        borrower: { select: { fullName: true, status: true, mergedIntoId: true, offersOptOutAt: true } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      borrowerId: r.borrowerId,
      phoneNumber: r.phoneNumber,
      fullName: r.borrower.fullName,
      active: r.borrower.status === 'ACTIVE' && r.borrower.mergedIntoId === null,
      optedOut: r.borrower.offersOptOutAt !== null,
    }));
  }

  async finish(id: string, status: 'SENT' | 'FAILED' | 'SKIPPED', error: string | null): Promise<void> {
    await this.db.smsCampaignRecipient.update({
      where: { id },
      data: { status, error: error?.slice(0, 500) ?? null, sentAt: new Date() },
    });
  }

  async markUnknown(claimedBefore: Date): Promise<number> {
    const { count } = await this.db.smsCampaignRecipient.updateMany({
      where: { status: 'SENDING', claimedAt: { lt: claimedBefore } },
      data: {
        status: 'UNKNOWN',
        error: 'The sender stopped before the gateway answered. Not sent again.',
      },
    });
    return count;
  }

  sentSince(since: Date): Promise<number> {
    return this.db.smsCampaignRecipient.count({
      where: { claimedAt: { gte: since }, status: { in: ['SENDING', 'SENT', 'FAILED', 'UNKNOWN'] } },
    });
  }

  queued(campaignId: string): Promise<number> {
    return this.db.smsCampaignRecipient.count({
      where: { campaignId, status: { in: ['QUEUED', 'SENDING'] } },
    });
  }

  async acceptsOffers(borrowerId: string): Promise<boolean> {
    const row = await this.db.borrower.findUnique({
      where: { id: borrowerId },
      select: { offersOptOutAt: true },
    });
    return row?.offersOptOutAt === null;
  }

  async setOffers(borrowerId: string, accepts: boolean, at: Date): Promise<void> {
    await this.db.borrower.update({
      where: { id: borrowerId },
      data: { offersOptOutAt: accepts ? null : at },
    });
  }
}
