'use client';

import {
  AlertTriangle,
  ArrowRight,
  BadgeDollarSign,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  FileCheck2,
  HandCoins,
  Hourglass,
  LayoutDashboard,
  Scale,
  Send,
  Users,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useApprovalSummary } from '@/features/approvals/hooks/use-approvals';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import { BarChart, DonutChart } from '@/shared/ui/charts';
import { SubTable } from '@/shared/ui/data-table-detail';
import { Alert, PageSkeleton } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { StatStrip } from '@/shared/ui/stat-strip';
import { useMoney } from '../../hooks/use-money';
import { useLendingDashboard } from '../../hooks/use-reports';
import { useUrlState } from '../../hooks/use-url-state';
import { percentOf } from '../../lib/format';
import { FilterSelect } from '../shared/filter-select';
import { LendingStatus } from '../shared/lending-status';
import { Money } from '../shared/money';
import { QueryError } from '../shared/query-error';
import { Section } from '../shared/section';

const ATTENTION_ICON = {
  APPLICATIONS: ClipboardList,
  DOCUMENTS: FileCheck2,
  DOCUMENTS_OVERDUE: Hourglass,
  UNKNOWN_DISBURSEMENTS: AlertTriangle,
  UNCONFIRMED_DISBURSEMENTS: Scale,
  QUEUED_DISBURSEMENTS: Send,
} as const;

/** The console's home: the book today, money moved, what needs attention, products and loan status. */
export function LendingDashboardPage() {
  const t = useTranslations('lending.dashboard');
  const tf = useTranslations('lending.fields');
  const money = useMoney();
  const url = useUrlState();
  const { can } = usePermissions();
  const dashboard = useLendingDashboard(url.get('providerId'));
  const approvals = useApprovalSummary(can('approvals:read') || can('approvals:approve'));

  if (dashboard.isPending) return <PageSkeleton />;
  if (dashboard.error || !dashboard.data)
    return <QueryError error={dashboard.error} onRetry={() => dashboard.refetch()} />;
  const d = dashboard.data;
  const statusTotal = d.statuses.reduce((sum, s) => sum + s.loans, 0);
  const inbox = approvals.data?.inbox ?? 0;

  return (
    <>
      <PageHeader
        icon={<LayoutDashboard />}
        title={t('title')}
        description={t('description', { date: d.businessDate })}
        actions={
          d.providers.length ? (
            <FilterSelect
              label={tf('provider')}
              value={d.providerId ?? ''}
              onChange={(providerId) => url.set({ providerId })}
              allLabel={tf('allProviders')}
              options={d.providers.map((p) => ({ value: p.id, label: p.name }))}
              className="w-56"
            />
          ) : undefined
        }
      />
      <div className="space-y-4">
        {d.devSwitches.length ? (
          <Alert tone="warning" title={t('devTitle')}>
            <ul className="list-disc ps-5">
              {d.devSwitches.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </Alert>
        ) : null}
        {d.fund && !d.fund.ledgerBalanced ? <Alert tone="danger" title={t('unbalanced')} /> : null}

        {d.attention.length || inbox ? (
          <Section title={t('attention')}>
            <ul className="divide-y divide-border text-sm">
              {inbox ? (
                <AttentionRow
                  href="/approvals"
                  icon={ClipboardCheck}
                  text={t('attentionKinds.APPROVALS', { count: inbox })}
                />
              ) : null}
              {d.attention.map((a) => (
                <AttentionRow
                  key={a.kind}
                  href={a.href}
                  icon={ATTENTION_ICON[a.kind as keyof typeof ATTENTION_ICON] ?? AlertTriangle}
                  text={t(`attentionKinds.${a.kind}`, { count: a.count })}
                />
              ))}
            </ul>
          </Section>
        ) : null}

        <StatStrip
          items={[
            {
              id: 'outstanding',
              label: t('outstanding'),
              value: money(d.totals.outstanding),
              icon: <BadgeDollarSign />,
              hint: t('activeLoans', { count: d.totals.loans }),
            },
            {
              id: 'par30',
              label: 'PAR 30+',
              value: percentOf(d.totals.par30, d.totals.principal),
              icon: <AlertTriangle />,
              tone: d.totals.par30 ? 'danger' : undefined,
              hint: money(d.totals.par30),
            },
            // A branch has no fund of its own.
            ...(d.totals.available === null
              ? []
              : [
                  {
                    id: 'available',
                    label: t('available'),
                    value: money(d.totals.available),
                    icon: <Wallet />,
                    tone: 'success' as const,
                  },
                ]),
            { id: 'npl', label: t('nplBorrowers'), value: d.totals.npl, icon: <Users /> },
          ]}
        />
        <StatStrip
          items={[
            {
              id: 'disbursedToday',
              label: t('disbursedToday'),
              value: money(d.movement.today.disbursed),
              icon: <Send />,
            },
            {
              id: 'collectedToday',
              label: t('collectedToday'),
              value: money(d.movement.today.collected),
              icon: <HandCoins />,
              tone: 'success',
            },
            {
              id: 'disbursedMonth',
              label: t('disbursedMonth'),
              value: money(d.movement.month.disbursed),
              icon: <Send />,
            },
            {
              id: 'collectedMonth',
              label: t('collectedMonth'),
              value: money(d.movement.month.collected.amount),
              icon: <HandCoins />,
            },
          ]}
        />

        <div className="grid gap-4 lg:grid-cols-3">
          <Section title={t('fortnight')} className="lg:col-span-2">
            <BarChart
              title={t('fortnight')}
              data={d.movement.chart}
              label={(p) => p.date.slice(5)}
              series={[
                { key: 'disbursed', label: t('disbursed') },
                { key: 'collected', label: t('collected') },
              ]}
              formatValue={(v) => money(v)}
              formatAxis={(v) => money(v).replace(/\.00$/, '')}
            />
          </Section>
          <Section title={t('loanStatus')}>
            <DonutChart
              title={t('loanStatus')}
              data={d.statuses
                .filter((s) => s.loans > 0)
                // The backend's labels are English: each row is named by its key here.
                .map((s) => ({
                  label: t.has(`statuses.${s.key}`) ? t(`statuses.${s.key}`) : s.label,
                  value: s.loans,
                }))}
              centerLabel={t('loans')}
              centerValue={statusTotal}
              legend="bottom"
            />
          </Section>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Section title={t('books')} className="lg:col-span-1">
            <dl className="space-y-1.5 text-sm">
              {(
                [
                  ['lentToDate', <Money key="l" value={d.lentToDate.amount} />],
                  ['loansToDate', d.lentToDate.loans],
                  ['borrowersServed', d.borrowersServed],
                  ...(d.fund
                    ? ([
                        ['capital', <Money key="c" value={d.fund.capital} />],
                        ['taxPayable', <Money key="t" value={d.fund.taxPayable} />],
                        ['taxUnremitted', <Money key="u" value={d.fund.taxCollectedUnremitted} />],
                      ] as const)
                    : []),
                ] as const
              ).map(([key, value]) => (
                <div key={key} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{t(`booksRows.${key}`)}</dt>
                  <dd className="tabular">{value}</dd>
                </div>
              ))}
              {d.fund ? (
                <div className="flex justify-between gap-3 border-t border-border pt-1.5">
                  <dt className="text-muted-foreground">{t('ledger')}</dt>
                  <dd className="flex items-center gap-1">
                    {d.fund.ledgerBalanced ? (
                      <CheckCircle2 className="size-4 text-success" aria-hidden />
                    ) : (
                      <Scale className="size-4 text-danger" aria-hidden />
                    )}
                    {d.fund.ledgerBalanced ? t('balanced') : t('notBalanced')}
                  </dd>
                </div>
              ) : null}
            </dl>
            {d.canSeeAccounting ? (
              <Link
                href="/admin/accounting"
                className="mt-3 inline-flex items-center gap-1 text-xs text-primary-text hover:underline"
              >
                {t('openAccounting')} <ArrowRight className="size-3" aria-hidden />
              </Link>
            ) : null}
          </Section>
          <Section title={t('products')} className="lg:col-span-2" flush>
            <SubTable
              caption={t('products')}
              data={d.products}
              getRowId={(p) => p.productId}
              emptyText={t('noProducts')}
              columns={[
                {
                  id: 'product',
                  header: tf('product'),
                  cell: (p) => (
                    <div>
                      <p>{p.productName}</p>
                      <p className="text-xs text-muted-foreground">{p.providerName}</p>
                    </div>
                  ),
                },
                {
                  id: 'status',
                  header: tf('status'),
                  cell: (p) => <LendingStatus status={p.status} />,
                },
                {
                  id: 'active',
                  header: t('activeShort'),
                  align: 'end',
                  cell: (p) => p.activeLoans,
                },
                {
                  id: 'outstanding',
                  header: tf('outstanding'),
                  align: 'end',
                  cell: (p) => <Money value={p.principalOutstanding} />,
                },
                {
                  id: 'par30',
                  header: 'PAR 30+',
                  align: 'end',
                  cell: (p) => percentOf(p.par30, p.principalOutstanding),
                },
              ]}
            />
          </Section>
        </div>
        {d.canSeeReports ? (
          <Link
            href="/admin/reports"
            className="inline-flex items-center gap-1 text-sm text-primary-text hover:underline"
          >
            {t('openReports')} <ArrowRight className="size-4" aria-hidden />
          </Link>
        ) : null}
      </div>
    </>
  );
}

function AttentionRow({
  href,
  icon: Icon,
  text,
}: Readonly<{ href: string; icon: typeof AlertTriangle; text: string }>) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-2 py-2 hover:text-primary-text">
        <Icon className="size-4 shrink-0 text-warning" aria-hidden />
        <span className="flex-1">{text}</span>
        <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
      </Link>
    </li>
  );
}
