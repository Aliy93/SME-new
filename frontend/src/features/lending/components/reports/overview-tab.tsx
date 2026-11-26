'use client';

import {
  AlertTriangle,
  BarChart3,
  Percent,
  Scale,
  Table2,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { formatDate } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import { BarChart, TrendChart } from '@/shared/ui/charts';
import { SubTable } from '@/shared/ui/data-table-detail';
import { StatStrip } from '@/shared/ui/stat-strip';
import { useMoney } from '../../hooks/use-money';
import { useReportOverview } from '../../hooks/use-reports';
import { percentOf } from '../../lib/format';
import { Money } from '../shared/money';
import { Section } from '../shared/section';
import { NBE_CLASSES, NON_PERFORMING } from './nbe';
import { Loaded, type ReportScope } from './report-shared';

function ChartOrTable({ table, onToggle }: Readonly<{ table: boolean; onToggle: () => void }>) {
  const t = useTranslations('lending.reports.overview');
  return (
    <Button variant="ghost" size="sm" onClick={onToggle} aria-pressed={table}>
      <Table2 aria-hidden />
      {table ? t('showChart') : t('showTable')}
    </Button>
  );
}

/**
 * The period at a glance: what was lent and received and how the two moved,
 * the book today and how the National Bank would class it, and the income
 * the receipts brought in.
 */
export function OverviewTab({ scope }: Readonly<{ scope: ReportScope }>) {
  const t = useTranslations('lending.reports');
  const locale = useLocale();
  const money = useMoney();
  const overview = useReportOverview({ ...scope });
  const [trendTable, setTrendTable] = useState(false);
  const [agingTable, setAgingTable] = useState(false);

  return (
    <Loaded query={overview}>
      {(o) => {
        const { disbursed, collected, book } = o;
        const npl = NON_PERFORMING.reduce(
          (sum, key) => sum + o.classification.classes[key].principal,
          0,
        );
        const classes = NBE_CLASSES.map((key) => ({
          key,
          label: t(`classes.${key}`),
          ...o.classification.classes[key],
        }));
        const income = collected.interest + collected.fee + collected.penalty;
        const periodLabel = (period: string) =>
          o.granularity === 'day'
            ? formatDate(`${period}T00:00:00Z`, locale, {
                day: 'numeric',
                month: 'short',
                timeZone: 'UTC',
              })
            : formatDate(`${period}-01T00:00:00Z`, locale, {
                month: 'short',
                year: '2-digit',
                timeZone: 'UTC',
              });
        return (
          <div className="space-y-4">
            <StatStrip
              items={[
                {
                  id: 'disbursed',
                  label: t('overview.disbursed'),
                  value: money(disbursed.amount),
                  icon: <TrendingUp />,
                  tone: 'info',
                  hint: t('overview.loans', {
                    count: disbursed.loans,
                    borrowers: disbursed.borrowers,
                  }),
                },
                {
                  id: 'collected',
                  label: t('overview.collected'),
                  value: money(collected.amount),
                  icon: <TrendingDown />,
                  tone: 'success',
                  hint: t('overview.receipts', { count: collected.receipts }),
                },
                {
                  id: 'book',
                  label: t('overview.book'),
                  value: money(book.outstanding.amount),
                  icon: <Wallet />,
                  hint: t('summary.loans', { count: book.outstanding.loans }),
                },
                {
                  // Not a "collection rate": a period's receipts include repayments of
                  // loans lent before it, so this rightly passes 100%.
                  id: 'ratio',
                  label: t('overview.ratio'),
                  value: percentOf(collected.amount, disbursed.amount),
                  icon: <Percent />,
                  hint: t('overview.ratioHint'),
                },
              ]}
            />
            <StatStrip
              items={[
                {
                  id: 'borrowers',
                  label: t('overview.borrowers'),
                  value: disbursed.borrowers,
                  icon: <Users />,
                  hint: t('overview.borrowersHint'),
                },
                {
                  id: 'average',
                  label: t('overview.average'),
                  value: disbursed.loans
                    ? money(Math.round(disbursed.amount / disbursed.loans))
                    : '—',
                  icon: <Scale />,
                  hint: t('overview.averageHint'),
                },
                {
                  id: 'overdue',
                  label: t('summary.overdue'),
                  value: money(book.overdue.amount),
                  icon: <AlertTriangle />,
                  tone: 'warning',
                  hint: t('summary.loans', { count: book.overdue.loans }),
                },
                {
                  id: 'par',
                  label: t('overview.par'),
                  value: percentOf(book.overdue.principal, book.outstanding.principal),
                  icon: <BarChart3 />,
                  tone: book.overdue.loans > 0 ? 'danger' : undefined,
                  hint: t('overview.parHint'),
                },
              ]}
            />

            <Section
              title={t('overview.trend')}
              description={o.granularity === 'day' ? t('overview.daily') : t('overview.monthly')}
              actions={
                <ChartOrTable table={trendTable} onToggle={() => setTrendTable((v) => !v)} />
              }
              flush={trendTable}
            >
              {trendTable ? (
                <SubTable
                  caption={t('overview.trend')}
                  data={o.trend}
                  getRowId={(p) => p.period}
                  columns={[
                    {
                      id: 'period',
                      header: t('overview.period'),
                      cell: (p) => periodLabel(p.period),
                    },
                    {
                      id: 'disbursed',
                      header: t('overview.disbursed'),
                      align: 'end',
                      cell: (p) => <Money value={p.disbursed} muted />,
                    },
                    {
                      id: 'collected',
                      header: t('overview.collected'),
                      align: 'end',
                      cell: (p) => <Money value={p.collected} muted />,
                    },
                  ]}
                />
              ) : (
                <TrendChart
                  title={t('overview.trend')}
                  data={o.trend}
                  label={(p) => periodLabel(p.period)}
                  series={[
                    { key: 'disbursed', label: t('overview.disbursed') },
                    { key: 'collected', label: t('overview.collected') },
                  ]}
                  formatValue={(v) => money(v)}
                  formatAxis={(v) => money(v).replace(/\.00$/, '')}
                />
              )}
            </Section>

            <div className="grid gap-4 lg:grid-cols-7">
              <Section
                className="lg:col-span-4"
                title={t('overview.classification')}
                description={t('overview.classificationHelp', {
                  ratio: percentOf(npl, o.classification.total.principal, 2),
                })}
                actions={
                  <ChartOrTable table={agingTable} onToggle={() => setAgingTable((v) => !v)} />
                }
                flush={agingTable}
              >
                {agingTable ? (
                  <SubTable
                    caption={t('overview.classification')}
                    data={classes}
                    getRowId={(c) => c.key}
                    columns={[
                      { id: 'class', header: t('cols.class'), cell: (c) => c.label },
                      { id: 'loans', header: t('cols.loans'), align: 'end', cell: (c) => c.loans },
                      {
                        id: 'principal',
                        header: t('parts.principal'),
                        align: 'end',
                        cell: (c) => <Money value={c.principal} muted />,
                      },
                      {
                        id: 'outstanding',
                        header: t('cols.outstanding'),
                        align: 'end',
                        cell: (c) => <Money value={c.outstanding} muted />,
                      },
                      {
                        id: 'share',
                        header: t('overview.share'),
                        align: 'end',
                        cell: (c) => percentOf(c.outstanding, o.classification.total.outstanding),
                      },
                    ]}
                  />
                ) : (
                  <BarChart
                    title={t('overview.classification')}
                    data={classes}
                    label={(c) => c.label}
                    series={[{ key: 'outstanding', label: t('cols.outstanding') }]}
                    showLegend={false}
                    formatValue={(v) => money(v)}
                    formatAxis={(v) => money(v).replace(/\.00$/, '')}
                  />
                )}
              </Section>

              <Section
                className="lg:col-span-3"
                title={t('overview.income')}
                description={t('overview.incomeHelp')}
              >
                <dl className="space-y-2.5 text-sm">
                  {(
                    [
                      ['interest', collected.interest],
                      ['fee', collected.fee],
                      ['penalty', collected.penalty],
                    ] as const
                  ).map(([key, value]) => (
                    <div key={key} className="flex items-center justify-between">
                      <dt className="text-muted-foreground">{t(`parts.${key}`)}</dt>
                      <dd>
                        <Money value={value} />
                      </dd>
                    </div>
                  ))}
                  <div className="flex items-center justify-between border-t border-border pt-2.5 font-semibold">
                    <dt>{t('overview.totalIncome')}</dt>
                    <dd>
                      <Money value={income} strong />
                    </dd>
                  </div>
                  {(
                    [
                      ['taxCollected', collected.tax],
                      ['principalRecovered', collected.principal],
                      ['overpaid', collected.excess],
                    ] as const
                  ).map(([key, value]) => (
                    <div key={key} className="flex items-center justify-between">
                      <dt className="text-muted-foreground">{t(`overview.${key}`)}</dt>
                      <dd>
                        <Money value={value} muted />
                      </dd>
                    </div>
                  ))}
                </dl>
              </Section>
            </div>
            {o.accruedThrough ? (
              <p className="text-xs text-muted-foreground">
                {t('balancesAsOf', {
                  date: formatDate(`${o.accruedThrough}T00:00:00Z`, locale, {
                    dateStyle: 'medium',
                    timeZone: 'UTC',
                  }),
                })}
              </p>
            ) : null}
          </div>
        );
      }}
    </Loaded>
  );
}
