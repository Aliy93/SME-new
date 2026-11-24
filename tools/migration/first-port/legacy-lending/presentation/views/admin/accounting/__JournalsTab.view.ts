import type { Prisma } from '#generated/prisma/client.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { dateFromDay, parseIsoDay, today } from '#modules/lending/domain/business-date.js';
import { JOURNAL_TYPES } from '#modules/lending/domain/types.js';

type Search = {
  providerId?: string;
  tab?: string;
  asOf?: string;
  type?: string;
  from?: string;
  to?: string;
  page?: string;
};

/** Data for admin/accounting/page.tsx › JournalsTab (the server component's data loading). */
export async function load({
  providerId,
  params,
}: {
  providerId: string;
  params: Search;
  currency: string;
}) {
  const to = parseIsoDay(params.to, today());
  const from = parseIsoDay(params.from, to - 30);
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 30;
  const where: Prisma.JournalEntryWhereInput = {
    providerId,
    businessDate: { gte: dateFromDay(from), lte: dateFromDay(to) },
    ...((JOURNAL_TYPES as readonly string[]).includes(params.type ?? '')
      ? { type: params.type }
      : {}),
  };
  const [journals, total] = await Promise.all([
    prisma.journalEntry.findMany({
      where,
      include: {
        lines: { include: { account: { select: { code: true, name: true } } } },
        loan: { select: { id: true, loanNumber: true } },
      },
      orderBy: [{ businessDate: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.journalEntry.count({ where }),
  ]);
  return { from, journals, page, pageSize, to, total };
}
