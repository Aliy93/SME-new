import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import { activeDevSwitches } from '#modules/lending/infrastructure/dev-switches.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';

/**
 * What the SME console shell showed around every page: changes waiting for
 * the viewer's approval, the provider a scoped member works for, and the
 * development switches that are on. (Navigation, branding and the user menu
 * are AppCore's shell.)
 */
export async function load() {
  const user = (await getCurrentUser())!;
  const [pendingApprovals, provider] = await Promise.all([
    hasPermission(user, 'approvals', 'read')
      ? prisma.pendingChange.count({
          where: {
            status: 'PENDING',
            NOT: { createdById: user.id },
            ...(user.providerId ? { providerId: user.providerId } : {}),
          },
        })
      : 0,
    user.providerId
      ? prisma.loanProvider.findUnique({ where: { id: user.providerId }, select: { name: true } })
      : null,
  ]);
  const devWarnings = activeDevSwitches();
  return { pendingApprovals, providerName: provider?.name ?? null, devWarnings };
}
