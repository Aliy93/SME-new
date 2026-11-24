import { isSmsConfigured } from '#modules/lending/infrastructure/sms.js';
import type { Prisma } from '#generated/prisma/client.js';
import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { readableTabs } from '#modules/lending/domain/access/permissions.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { normalizePhone } from '#modules/lending/domain/format.js';
import {
  TEMPLATE_DEFINITIONS,
  TEMPLATES_BY_CODE,
} from '#modules/lending/domain/notification-templates.js';

const STATUSES = [
  { value: 'SENT', label: 'Sent', variant: 'success' },
  { value: 'FAILED', label: 'Failed', variant: 'destructive' },
  { value: 'SKIPPED', label: 'Skipped', variant: 'outline' },
] as const;
const RECENT_DAYS = 30;

/** Data for admin/notifications/page.tsx (the server component's data loading). */
export async function load({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    status?: string;
    template?: string;
    phone?: string;
    from?: string;
    to?: string;
    page?: string;
  }>;
}) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const tabs = readableTabs(user, 'notifications');
  const can = (tab: string) => tabs.find((entry) => entry.tab === tab);
  if (tabs.length === 0) {
    return { __early: 0 as const };
  }
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 50;
  const scope: Prisma.NotificationLogWhereInput = user.providerId
    ? { providerId: user.providerId }
    : {};
  const phone = params.phone?.trim();
  const where: Prisma.NotificationLogWhereInput = {
    ...scope,
    ...(STATUSES.some((s) => s.value === params.status) ? { status: params.status } : {}),
    // Unknown codes are ignored rather than matched, so a stale link shows everything instead of nothing.
    ...(params.template && TEMPLATES_BY_CODE.has(params.template)
      ? { template: params.template }
      : {}),
    ...(phone ? { recipient: { contains: normalizePhone(phone) || phone } } : {}),
    ...(params.from || params.to
      ? {
          createdAt: {
            ...(params.from ? { gte: new Date(`${params.from}T00:00:00Z`) } : {}),
            ...(params.to ? { lte: new Date(`${params.to}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
  };
  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000);
  const [settings, saved, counts, logs, total] = await Promise.all([
    getSettings(),
    can('templates') ? prisma.notificationTemplate.findMany() : [],
    prisma.notificationLog.groupBy({
      by: ['status'],
      where: { ...scope, createdAt: { gte: since } },
      _count: { _all: true },
    }),
    can('logs')
      ? prisma.notificationLog.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * pageSize,
          take: pageSize,
        })
      : [],
    can('logs') ? prisma.notificationLog.count({ where }) : 0,
  ]);
  const savedByCode = new Map(saved.map((row) => [row.code, row]));
  const templates = TEMPLATE_DEFINITIONS.map((definition) => {
    const row = savedByCode.get(definition.code);
    return {
      code: definition.code,
      name: definition.name,
      trigger: definition.trigger,
      bodyEn: row?.bodyEn ?? definition.bodyEn,
      bodyAm: row ? (row.bodyAm ?? '') : definition.bodyAm,
      active: row?.active ?? true,
      defaultEn: definition.bodyEn,
      defaultAm: definition.bodyAm,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  });
  const defaultTab = can(params.tab ?? '') ? params.tab! : tabs[0]!.tab;
  const sinceIso = since.toISOString().slice(0, 10);
  const smsConfigured = isSmsConfigured();
  return {
    counts,
    defaultTab,
    logs,
    page,
    pageSize,
    params,
    settings,
    sinceIso,
    smsConfigured,
    tabs,
    templates,
    total,
    user,
  };
}
