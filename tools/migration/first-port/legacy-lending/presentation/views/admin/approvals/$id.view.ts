import { canDecide } from '#modules/lending/application/approvals.js';
import { notFound } from '#modules/lending/presentation/views/view-context.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { buildChangeView } from '#modules/lending/application/approval-view.js';

/** Data for admin/approvals/[id]/page.tsx (the server component's data loading). */
export async function load({ params }: { params: Promise<{ id: string }> }) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const { id } = await params;
  const change = await prisma.pendingChange.findUnique({
    where: { id },
  });
  if (!change || (user.providerId && change.providerId !== user.providerId)) notFound();
  const view = await buildChangeView(change);
  const pending = change.status === 'PENDING';
  const changed = view.rows.filter((r) => r.changed);
  const unchanged = view.rows.filter((r) => !r.changed);
  const compare = view.comparedWith !== null;
  const beforeLabel = view.comparedWith === 'NOW' ? 'Now' : 'Before';
  const userCanDecide = canDecide(user, view.kind);
  return { beforeLabel, change, changed, compare, pending, unchanged, user, userCanDecide, view };
}
