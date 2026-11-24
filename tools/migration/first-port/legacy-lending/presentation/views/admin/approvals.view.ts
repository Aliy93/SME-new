import { canDecide, CHANGE_HANDLERS } from '#modules/lending/application/approvals.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { summarizeChange } from '#modules/lending/application/approval-view.js';

const TABS = [
  { key: 'PENDING', label: 'Waiting' },
  { key: 'APPROVED', label: 'Approved' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'CANCELLED', label: 'Withdrawn' },
];

/** Data for admin/approvals/page.tsx (the server component's data loading). */
export async function load({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const status = TABS.some((t) => t.key === params.status) ? params.status! : 'PENDING';
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 20;
  const scope = user.providerId ? { providerId: user.providerId } : {};
  const where = { status, ...scope };
  const [changes, total, counts] = await Promise.all([
    prisma.pendingChange.findMany({
      where,
      // Oldest first while waiting, so nothing sits at the bottom of the queue.
      orderBy: { createdAt: status === 'PENDING' ? 'asc' : 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.pendingChange.count({ where }),
    prisma.pendingChange.groupBy({ by: ['status'], where: scope, _count: true }),
  ]);
  const rows = await Promise.all(
    changes.map(async (change) => ({ change, summary: await summarizeChange(change) })),
  );
  const pending = status === 'PENDING';
  const decidableKinds = Object.keys(CHANGE_HANDLERS).filter((kind) => canDecide(user, kind));
  return { counts, decidableKinds, page, pageSize, pending, rows, status, total, user };
}
