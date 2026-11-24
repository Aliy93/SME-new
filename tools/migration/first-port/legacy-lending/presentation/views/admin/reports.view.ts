import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { dayToIso, parseIsoDay, today } from '#modules/lending/domain/business-date.js';
import { isNbeClass } from '#modules/lending/domain/report-helpers.js';

const MAX_RANGE_DAYS = 3660;
const TABS: {
  key: string;
  label: string;
  ranged: boolean;
  searchable?: boolean;
  exports: { report: string; label: string }[];
}[] = [
  { key: 'overview', label: 'Overview', ranged: true, exports: [] },
  {
    key: 'portfolio',
    label: 'Portfolio',
    ranged: false,
    exports: [{ report: 'portfolio', label: 'Export CSV' }],
  },
  {
    key: 'aging',
    label: 'Aging & classification',
    ranged: false,
    searchable: true,
    exports: [
      { report: 'classification', label: 'Export classification' },
      { report: 'aging', label: 'Export DPD buckets' },
      { report: 'borrower-aging', label: 'Export borrowers' },
    ],
  },
  {
    key: 'collections',
    label: 'Collections',
    ranged: true,
    exports: [
      { report: 'collections', label: 'Export daily totals' },
      { report: 'receipts', label: 'Export receipts' },
    ],
  },
  {
    key: 'income',
    label: 'Income',
    ranged: true,
    exports: [{ report: 'income', label: 'Export CSV' }],
  },
  {
    key: 'disbursements',
    label: 'Disbursements',
    ranged: true,
    exports: [{ report: 'disbursements', label: 'Export CSV' }],
  },
  {
    key: 'funds',
    label: 'Fund utilization',
    ranged: true,
    exports: [{ report: 'fund-utilization', label: 'Export CSV' }],
  },
  {
    key: 'regulatory',
    label: 'NBE loan register',
    ranged: true,
    searchable: true,
    exports: [{ report: 'regulatory', label: 'Export register' }],
  },
];

/** Data for admin/reports/page.tsx (the server component's data loading). */
export async function load({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    providerId?: string;
    from?: string;
    to?: string;
    q?: string;
    class?: string;
    page?: string;
  }>;
}) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const tab = TABS.find((t) => t.key === params.tab) ?? TABS[0];
  const providerId = user.providerId ?? (params.providerId || null);
  const T = today();
  let to = parseIsoDay(params.to, T);
  let from = parseIsoDay(params.from, to - 30);
  if (from > to) [from, to] = [to, from];
  if (to - from > MAX_RANGE_DAYS) from = to - MAX_RANGE_DAYS;
  const q = tab!.searchable ? params.q?.trim() || undefined : undefined;
  const classification = tab!.key === 'aging' && isNbeClass(params.class) ? params.class : null;
  const page = Math.max(1, Number(params.page) || 1);
  const currency = String((await getSettings())['platform.currency'] || 'ETB');
  const providers = user.providerId
    ? []
    : await prisma.loanProvider.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      });
  const scope = !user.providerId && providerId ? { providerId } : {};
  const range = { from: dayToIso(from), to: dayToIso(to) };
  const explicitRange = params.from || params.to ? range : {};
  const viewParams = {
    tab: tab!.key,
    ...scope,
    ...(tab!.ranged ? range : {}),
    q,
    class: classification ?? undefined,
  };
  const exportQuery = new URLSearchParams({
    ...(providerId ? { providerId } : {}),
    ...range,
    ...(q ? { q } : {}),
    ...(classification ? { class: classification } : {}),
  });
  return {
    T,
    classification,
    currency,
    explicitRange,
    exportQuery,
    from,
    page,
    providerId,
    providers,
    q,
    range,
    scope,
    tab,
    to,
    user,
    viewParams,
  };
}
