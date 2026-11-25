'use client';

import { BarChart3 } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { TrendChart } from '@/shared/ui/charts';
import { DataTable, type DataTableColumn } from '@/shared/ui/data-table';
import { SubTable } from '@/shared/ui/data-table-detail';
import { useDataTableLabels } from '@/shared/ui/data-table-labels';
import { PageSkeleton } from '@/shared/ui/feedback';
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/menu';
import { PageHeader } from '@/shared/ui/page-header';
import { StatStrip } from '@/shared/ui/stat-strip';
import { useMoney } from '../../hooks/use-money';
import { useMyScope } from '../../hooks/use-my-scope';
import {
  useReportAging,
  useReportBorrowerAging,
  useReportCollections,
  useReportDisbursements,
  useReportFundUtilization,
  useReportIncome,
  useReportOverview,
  useReportPortfolio,
  useReportProducts,
  useReportProviders,
  useReportRegulatory,
} from '../../hooks/use-reports';
import { useUrlState, type UrlState } from '../../hooks/use-url-state';
import { isoToday, percentOf } from '../../lib/format';
import { BorrowerCell } from '../shared/borrower-cell';
import { DateRangeFilter, rangeOf } from '../shared/date-range-filter';
import { ExportMenu } from '../shared/export-menu';
import { FilterSelect } from '../shared/filter-select';
import { LendingStatus } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';
import { Money } from '../shared/money';
import { QueryError } from '../shared/query-error';
import { Section } from '../shared/section';
import { NBE_CLASSES, NON_PERFORMING } from './nbe';

/** `fund`: drawn from a provider's accounts, which have no branches. */
const TABS = [
  { key: 'overview', ranged: true },
  { key: 'portfolio', ranged: false },
  { key: 'aging', ranged: false },
  { key: 'collections', ranged: true },
  { key: 'income', ranged: true, fund: true },
  { key: 'disbursements', ranged: true },
  { key: 'funds', ranged: true, fund: true },
  { key: 'products', ranged: false },
  { key: 'regulatory', ranged: true },
] as const satisfies ReadonlyArray<{ key: string; ranged: boolean; fund?: boolean }>;

type Scope = {
  providerId: string;
  from: string;
  to: string;
};

/** Management, regulatory and accounting reports, each with its CSV export. */
export function ReportsPage() {
  const t = useTranslations('lending.reports');
  const tf = useTranslations('lending.fields');
  const url = useUrlState();
  const providers = useReportProviders();
  const someBranches = !!useMyScope().data?.units.length;
  const tabs = TABS.filter((x) => !(someBranches && 'fund' in x));
  const tab = tabs.find((x) => x.key === url.get('tab')) ?? TABS[0];
  const defaults = { from: isoToday(-30), to: isoToday() };
  const scope: Scope = { providerId: url.get('providerId'), ...rangeOf(url, defaults) };

  return (
    <>
      <PageHeader
        icon={<BarChart3 />}
        title={t('title')}
        description={t('description')}
        actions={
          providers.data?.length ? (
            <FilterSelect
              label={tf('provider')}
              value={scope.providerId}
              onChange={(providerId) => url.filter({ providerId })}
              allLabel={tf('allProviders')}
              options={providers.data.map((p) => ({ value: p.id, label: p.name }))}
              className="w-56"
            />
          ) : undefined
        }
      />
      <Tabs
        value={tab.key}
        onValueChange={(next) =>
          url.set({ tab: next === 'overview' ? null : next, page: null, q: null, class: null })
        }
      >
        <TabsList className="mb-4 overflow-x-auto">
          {tabs.map((x) => (
            <TabsTrigger key={x.key} value={x.key}>
              {t(`tabs.${x.key}`)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {tab.ranged ? (
        <div className="mb-4">
          <DateRangeFilter url={url} defaults={defaults} />
        </div>
      ) : null}
      {tab.key === 'overview' ? <Overview scope={scope} /> : null}
      {tab.key === 'portfolio' ? <Portfolio scope={scope} /> : null}
      {tab.key === 'aging' ? <Aging scope={scope} url={url} /> : null}
      {tab.key === 'collections' ? <Collections scope={scope} /> : null}
      {tab.key === 'income' ? <Income scope={scope} /> : null}
      {tab.key === 'disbursements' ? <Disbursements scope={scope} /> : null}
      {tab.key === 'funds' ? <Funds scope={scope} /> : null}
      {tab.key === 'products' ? <Products scope={scope} /> : null}
      {tab.key === 'regulatory' ? <Regulatory scope={scope} url={url} /> : null}
    </>
  );
}

function Export({
  report,
  scope,
  extra,
}: Readonly<{ report: string; scope: Scope; extra?: Record<string, string> }>) {
  const t = useTranslations('lending.reports');
  return (
    <ExportMenu
      path="/reports/export"
      query={{ report, ...scope, ...extra }}
      fallbackName={`${report}`}
    >
      {t(`exports.${report}`)}
    </ExportMenu>
  );
}

/** A query's loading and error states around its content. */
function Loaded<T>({
  query,
  children,
}: Readonly<{
  query: { data: T | undefined; isPending: boolean; error: unknown; refetch: () => unknown };
  children: (data: T) => ReactNode;
}>) {
  if (query.isPending) return <PageSkeleton />;
  if (query.error || query.data === undefined)
    return <QueryError error={query.error} onRetry={() => query.refetch()} />;
  return <>{children(query.data)}</>;
}

function Overview({ scope }: Readonly<{ scope: Scope }>) {
  const t = useTranslations('lending.reports');
  const money = useMoney();
  const overview = useReportOverview(scope);
  return (
    <Loaded query={overview}>
      {(o) => {
        const npl = NON_PERFORMING.reduce(
          (sum, key) => sum + o.classification.classes[key].principal,
          0,
        );
        const book = o.portfolio.reduce((sum, p) => sum + p.totalOutstanding, 0);
        return (
          <div className="space-y-4">
            <StatStrip
              items={[
                {
                  id: 'disbursed',
                  label: t('overview.disbursed'),
                  value: money(o.disbursed.amount),
                  icon: <BarChart3 />,
                  hint: t('overview.loans', {
                    count: o.disbursed.loans,
                    borrowers: o.disbursed.borrowers,
                  }),
                },
                {
                  id: 'collected',
                  label: t('overview.collected'),
                  value: money(o.collected.amount),
                  icon: <BarChart3 />,
                  tone: 'success',
                  hint: t('overview.receipts', { count: o.collected.receipts }),
                },
                { id: 'book', label: t('overview.book'), value: money(book), icon: <BarChart3 /> },
                {
                  id: 'npl',
                  label: t('overview.nplRatio'),
                  value: percentOf(npl, o.classification.total.principal, 2),
                  icon: <BarChart3 />,
                  tone: npl > 0 ? 'danger' : undefined,
                },
              ]}
            />
            <Section title={t('overview.trend')}>
              <TrendChart
                title={t('overview.trend')}
                data={o.trend}
                label={(d) => d.period}
                series={[
                  { key: 'disbursed', label: t('overview.disbursed') },
                  { key: 'collected', label: t('overview.collected') },
                ]}
                formatValue={(v) => money(v)}
                formatAxis={(v) => money(v).replace(/\.00$/, '')}
              />
            </Section>
            <Section title={t('overview.collectedSplit')}>
              <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
                {(['principal', 'interest', 'fee', 'penalty', 'tax', 'excess'] as const).map(
                  (key) => (
                    <div key={key}>
                      <dt className="text-xs text-muted-foreground">{t(`parts.${key}`)}</dt>
                      <dd>
                        <Money value={o.collected[key]} />
                      </dd>
                    </div>
                  ),
                )}
              </dl>
            </Section>
          </div>
        );
      }}
    </Loaded>
  );
}

function Portfolio({ scope }: Readonly<{ scope: Scope }>) {
  const t = useTranslations('lending.reports');
  const rows = useReportPortfolio({ providerId: scope.providerId });
  type Row = NonNullable<typeof rows.data>[number];
  const columns: DataTableColumn<Row>[] = [
    { id: 'provider', header: t('cols.provider'), hideable: false, cell: (r) => r.providerName },
    { id: 'loans', header: t('cols.activeLoans'), align: 'end', cell: (r) => r.activeLoans },
    {
      id: 'principal',
      header: t('parts.principal'),
      align: 'end',
      cell: (r) => <Money value={r.principal} />,
    },
    {
      id: 'outstanding',
      header: t('cols.outstanding'),
      align: 'end',
      cell: (r) => <Money value={r.totalOutstanding} strong />,
    },
    {
      id: 'overdue',
      header: t('cols.overdue'),
      align: 'end',
      cell: (r) => <Money value={r.overduePrincipal} muted />,
    },
    { id: 'par1', header: 'PAR 1+', align: 'end', cell: (r) => percentOf(r.par1, r.principal) },
    { id: 'par30', header: 'PAR 30+', align: 'end', cell: (r) => percentOf(r.par30, r.principal) },
    { id: 'par90', header: 'PAR 90+', align: 'end', cell: (r) => percentOf(r.par90, r.principal) },
    {
      id: 'npl',
      header: t('cols.nplBorrowers'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => r.nplBorrowers,
    },
    {
      id: 'cash',
      header: t('cols.cash'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => <Money value={r.cash} />,
    },
    {
      id: 'accrued',
      header: t('cols.accruedThrough'),
      hideOnMobile: true,
      cell: (r) => r.accruedThrough ?? '—',
    },
  ];
  return (
    <LendingTable
      caption={t('tabs.portfolio')}
      query={rows}
      columns={columns}
      getRowId={(r) => r.providerId}
      actions={<Export report="portfolio" scope={scope} />}
    />
  );
}

function Aging({ scope, url }: Readonly<{ scope: Scope; url: UrlState }>) {
  const t = useTranslations('lending.reports');
  const tc = useTranslations('common');
  const aging = useReportAging({ providerId: scope.providerId });
  const cls = url.get('class');
  const borrowers = useReportBorrowerAging({
    providerId: scope.providerId,
    class: cls,
    q: url.get('q'),
    page: url.page,
    pageSize: url.pageSize,
  });
  type B = NonNullable<typeof borrowers.data>['items'][number];
  const borrowerColumns: DataTableColumn<B>[] = [
    {
      id: 'borrower',
      header: t('cols.borrower'),
      hideable: false,
      cell: (b) => (
        <Link href={`/admin/borrowers/${b.borrowerId}`} className="hover:underline">
          <BorrowerCell borrower={{ fullName: b.borrowerName, phoneNumber: b.phoneNumber }} />
        </Link>
      ),
    },
    {
      id: 'providers',
      header: t('cols.provider'),
      hideOnMobile: true,
      cell: (b) => b.providers.join(', '),
    },
    {
      id: 'loans',
      header: t('cols.loans'),
      cell: (b) => (
        <Link
          href={`/admin/loans/${b.worstLoanId}`}
          className="font-mono text-xs text-primary-text hover:underline"
        >
          {b.loanNumbers.join(' ')}
        </Link>
      ),
    },
    {
      id: 'dpd',
      header: t('cols.dpd'),
      align: 'end',
      cell: (b) => <span className="font-semibold text-danger tabular">{b.daysPastDue}</span>,
    },
    { id: 'class', header: t('cols.class'), cell: (b) => t(`classes.${b.classification}`) },
    {
      id: 'overdue',
      header: t('cols.overdue'),
      align: 'end',
      hideOnMobile: true,
      cell: (b) => <Money value={b.overduePrincipal} />,
    },
    {
      id: 'outstanding',
      header: t('cols.outstanding'),
      align: 'end',
      cell: (b) => <Money value={b.totalOutstanding} strong />,
    },
  ];

  return (
    <div className="space-y-4">
      <Loaded query={aging}>
        {(a) => {
          const rows =
            a.classification.length > 1
              ? [...a.classification, { providerId: 'total', providerName: t('total'), ...a.total }]
              : a.classification;
          return (
            <>
              <Section
                title={t('aging.classification')}
                description={t('aging.classificationHelp')}
                actions={<Export report="classification" scope={scope} />}
                flush
              >
                <SubTable
                  caption={t('aging.classification')}
                  data={rows}
                  getRowId={(r) => r.providerId}
                  columns={[
                    { id: 'provider', header: t('cols.provider'), cell: (r) => r.providerName },
                    ...NBE_CLASSES.map((key) => ({
                      id: key,
                      header: t(`classes.${key}`),
                      align: 'end' as const,
                      cell: (r: (typeof rows)[number]) => (
                        <span className="tabular">
                          {r.classes[key].loans} · <Money value={r.classes[key].principal} muted />
                        </span>
                      ),
                    })),
                    {
                      id: 'npl',
                      header: t('aging.nplRatio'),
                      align: 'end' as const,
                      cell: (r) =>
                        percentOf(
                          NON_PERFORMING.reduce((sum, key) => sum + r.classes[key].principal, 0),
                          r.total.principal,
                          2,
                        ),
                    },
                  ]}
                />
              </Section>
              <Section
                title={t('aging.buckets')}
                actions={<Export report="aging" scope={scope} />}
                flush
              >
                <SubTable
                  caption={t('aging.buckets')}
                  data={a.buckets}
                  getRowId={(b) => b.bucket}
                  columns={[
                    { id: 'bucket', header: t('cols.dpd'), cell: (b) => b.bucket },
                    { id: 'loans', header: t('cols.loans'), align: 'end', cell: (b) => b.loans },
                    {
                      id: 'principal',
                      header: t('parts.principal'),
                      align: 'end',
                      cell: (b) => <Money value={b.principal} />,
                    },
                    {
                      id: 'outstanding',
                      header: t('cols.outstanding'),
                      align: 'end',
                      cell: (b) => <Money value={b.totalOutstanding} />,
                    },
                  ]}
                />
              </Section>
            </>
          );
        }}
      </Loaded>
      <LendingTable
        tableId="lending-borrower-aging"
        caption={t('aging.borrowers')}
        query={borrowers}
        url={url}
        columns={borrowerColumns}
        getRowId={(b) => b.borrowerId}
        search={t('aging.search')}
        emptyTitle={cls ? t('aging.noneInClass') : t('aging.nonePastDue')}
        filters={
          <FilterSelect
            label={t('cols.class')}
            value={cls}
            onChange={(next) => url.filter({ class: next })}
            allLabel={t('aging.pastDue')}
            options={NBE_CLASSES.map((key) => ({ value: key, label: t(`classes.${key}`) }))}
          />
        }
        actions={
          <Export report="borrower-aging" scope={scope} extra={{ class: cls, q: url.get('q') }} />
        }
      />
      <p className="text-xs text-muted-foreground">
        {tc('all')}: {t('aging.footnote')}
      </p>
    </div>
  );
}

function Collections({ scope }: Readonly<{ scope: Scope }>) {
  const t = useTranslations('lending.reports');
  const locale = useLocale();
  const money = useMoney();
  const report = useReportCollections(scope);
  return (
    <Loaded query={report}>
      {(c) => (
        <Section
          title={t('tabs.collections')}
          description={
            Object.entries(c.byChannel)
              .map(([channel, v]) =>
                t('collections.channel', {
                  channel,
                  receipts: v.receipts,
                  amount: money(v.amount),
                }),
              )
              .join(' · ') || t('collections.none')
          }
          actions={
            <>
              <Export report="collections" scope={scope} />
              <Export report="receipts" scope={scope} />
            </>
          }
          flush
        >
          <SubTable
            caption={t('tabs.collections')}
            data={[...c.rows, c.total]}
            getRowId={(r) => r.date}
            emptyText={t('collections.none')}
            columns={[
              {
                id: 'date',
                header: t('cols.date'),
                cell: (r) =>
                  r.date === 'Total' ? <strong>{t('total')}</strong> : formatDate(r.date, locale),
              },
              { id: 'receipts', header: t('cols.receipts'), align: 'end', cell: (r) => r.receipts },
              {
                id: 'amount',
                header: t('cols.amount'),
                align: 'end',
                cell: (r) => <Money value={r.amount} strong />,
              },
              ...(['principal', 'interest', 'fee', 'penalty', 'tax', 'excess'] as const).map(
                (key) => ({
                  id: key,
                  header: t(`parts.${key}`),
                  align: 'end' as const,
                  cell: (r: (typeof c.rows)[number]) => <Money value={r[key]} muted />,
                }),
              ),
            ]}
          />
        </Section>
      )}
    </Loaded>
  );
}

function Income({ scope }: Readonly<{ scope: Scope }>) {
  const t = useTranslations('lending.reports');
  const rows = useReportIncome(scope);
  type Row = NonNullable<typeof rows.data>[number];
  const m = (key: keyof Row) => (r: Row) => <Money value={r[key] as number} muted />;
  const columns: DataTableColumn<Row>[] = [
    { id: 'provider', header: t('cols.provider'), hideable: false, cell: (r) => r.providerName },
    { id: 'ie', header: t('income.interestEarned'), align: 'end', cell: m('interestEarned') },
    { id: 'fe', header: t('income.feeEarned'), align: 'end', cell: m('feeEarned') },
    { id: 'pe', header: t('income.penaltyEarned'), align: 'end', cell: m('penaltyEarned') },
    { id: 'wo', header: t('income.writeOffs'), align: 'end', cell: m('writeOffs') },
    {
      id: 'net',
      header: t('income.net'),
      align: 'end',
      cell: (r) => <Money value={r.netIncome} strong negative />,
    },
    {
      id: 'ic',
      header: t('income.interestCollected'),
      align: 'end',
      hideOnMobile: true,
      cell: m('interestCollected'),
    },
    {
      id: 'fc',
      header: t('income.feeCollected'),
      align: 'end',
      hideOnMobile: true,
      cell: m('feeCollected'),
    },
    {
      id: 'pc',
      header: t('income.penaltyCollected'),
      align: 'end',
      hideOnMobile: true,
      cell: m('penaltyCollected'),
    },
    {
      id: 'tch',
      header: t('income.taxCharged'),
      align: 'end',
      hideOnMobile: true,
      cell: m('taxCharged'),
    },
    {
      id: 'tco',
      header: t('income.taxCollected'),
      align: 'end',
      hideOnMobile: true,
      cell: m('taxCollected'),
    },
  ];
  return (
    <LendingTable
      caption={t('tabs.income')}
      query={rows}
      columns={columns}
      getRowId={(r) => r.providerId}
      actions={<Export report="income" scope={scope} />}
    />
  );
}

function Disbursements({ scope }: Readonly<{ scope: Scope }>) {
  const t = useTranslations('lending.reports');
  const locale = useLocale();
  const rows = useReportDisbursements(scope);
  type Row = NonNullable<typeof rows.data>[number];
  const columns: DataTableColumn<Row>[] = [
    {
      id: 'at',
      header: t('cols.requested'),
      cell: (r) => <span className="text-xs">{formatDateTime(r.requestedAt, locale)}</span>,
    },
    {
      id: 'loan',
      header: t('cols.loan'),
      hideable: false,
      cell: (r) => (
        <Link
          href={`/admin/loans/${r.loanId}`}
          className="font-mono text-primary-text hover:underline"
        >
          {r.loanNumber}
        </Link>
      ),
    },
    {
      id: 'borrower',
      header: t('cols.borrower'),
      cell: (r) => (
        <BorrowerCell borrower={{ fullName: r.borrowerName, phoneNumber: r.borrowerPhone }} />
      ),
    },
    {
      id: 'product',
      header: t('cols.product'),
      hideOnMobile: true,
      cell: (r) => `${r.product} · ${r.provider}`,
    },
    {
      id: 'amount',
      header: t('cols.amount'),
      align: 'end',
      cell: (r) => <Money value={r.amount} strong />,
    },
    { id: 'status', header: t('cols.status'), cell: (r) => <LendingStatus status={r.status} /> },
    {
      id: 'loanStatus',
      header: t('cols.loanStatus'),
      hideOnMobile: true,
      cell: (r) => <LendingStatus status={r.loanStatus} />,
    },
    {
      id: 'detail',
      header: t('cols.detail'),
      hideOnMobile: true,
      className: 'max-w-64 text-xs text-muted-foreground',
      cell: (r) => r.cbsReference ?? r.error ?? (r.httpStatus ? `HTTP ${r.httpStatus}` : '—'),
    },
  ];
  return (
    <LendingTable
      tableId="lending-report-disbursements"
      caption={t('tabs.disbursements')}
      query={rows}
      columns={columns}
      getRowId={(r) => r.id}
      actions={<Export report="disbursements" scope={scope} />}
    />
  );
}

function Funds({ scope }: Readonly<{ scope: Scope }>) {
  const t = useTranslations('lending.reports');
  const rows = useReportFundUtilization(scope);
  type Row = NonNullable<typeof rows.data>[number];
  const columns: DataTableColumn<Row>[] = [
    { id: 'provider', header: t('cols.provider'), hideable: false, cell: (r) => r.providerName },
    {
      id: 'capital',
      header: t('funds.capital'),
      align: 'end',
      cell: (r) => <Money value={r.capital} />,
    },
    { id: 'cash', header: t('cols.cash'), align: 'end', cell: (r) => <Money value={r.cash} /> },
    {
      id: 'reserved',
      header: t('funds.reserved'),
      align: 'end',
      cell: (r) => <Money value={r.reserved} muted />,
    },
    {
      id: 'available',
      header: t('funds.available'),
      align: 'end',
      cell: (r) => <Money value={r.available} strong />,
    },
    {
      id: 'outstanding',
      header: t('funds.principalOut'),
      align: 'end',
      cell: (r) => <Money value={r.principalOutstanding} />,
    },
    {
      id: 'utilization',
      header: t('funds.utilization'),
      align: 'end',
      cell: (r) => (r.utilization === null ? '—' : `${(r.utilization * 100).toFixed(1)}%`),
    },
    {
      id: 'disbursed',
      header: t('funds.disbursed'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => <Money value={r.disbursed} muted />,
    },
    {
      id: 'recovered',
      header: t('funds.recovered'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => <Money value={r.principalRecovered} muted />,
    },
  ];
  return (
    <LendingTable
      caption={t('tabs.funds')}
      query={rows}
      columns={columns}
      getRowId={(r) => r.providerId}
      actions={<Export report="fund-utilization" scope={scope} />}
    />
  );
}

function Products({ scope }: Readonly<{ scope: Scope }>) {
  const t = useTranslations('lending.reports');
  const rows = useReportProducts({ providerId: scope.providerId });
  type Row = NonNullable<typeof rows.data>[number];
  const columns: DataTableColumn<Row>[] = [
    {
      id: 'product',
      header: t('cols.product'),
      hideable: false,
      cell: (r) => (
        <Link href={`/admin/products/${r.productId}`} className="text-primary-text hover:underline">
          {r.productName}
          <span className="block text-xs text-muted-foreground">{r.providerName}</span>
        </Link>
      ),
    },
    { id: 'status', header: t('cols.status'), cell: (r) => <LendingStatus status={r.status} /> },
    { id: 'active', header: t('cols.activeLoans'), align: 'end', cell: (r) => r.activeLoans },
    {
      id: 'outstanding',
      header: t('funds.principalOut'),
      align: 'end',
      cell: (r) => <Money value={r.principalOutstanding} />,
    },
    { id: 'pastDue', header: t('products.pastDue'), align: 'end', cell: (r) => r.pastDueLoans },
    {
      id: 'par30',
      header: 'PAR 30+',
      align: 'end',
      cell: (r) => percentOf(r.par30, r.principalOutstanding),
    },
    {
      id: 'disbursed',
      header: t('products.disbursed'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => r.disbursedLoans,
    },
    {
      id: 'disbursedAmount',
      header: t('products.disbursedAmount'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => <Money value={r.disbursedAmount} muted />,
    },
    {
      id: 'paidOff',
      header: t('products.paidOff'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => r.paidOffLoans,
    },
    {
      id: 'writtenOff',
      header: t('products.writtenOff'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => r.writtenOffLoans,
    },
  ];
  return (
    <LendingTable
      caption={t('tabs.products')}
      query={rows}
      columns={columns}
      getRowId={(r) => r.productId}
    />
  );
}

function Regulatory({ scope, url }: Readonly<{ scope: Scope; url: UrlState }>) {
  const t = useTranslations('lending.reports');
  const tc = useTranslations('common');
  const labels = useDataTableLabels();
  const locale = useLocale();
  const register = useReportRegulatory({
    ...scope,
    q: url.get('q'),
    page: url.page,
    pageSize: url.pageSize,
  });
  return (
    <Loaded query={register}>
      {(r) => {
        type Row = (typeof r.rows)[number];
        const columns: DataTableColumn<Row>[] = [
          {
            id: 'name',
            header: t('cols.borrower'),
            hideable: false,
            cell: (x) => (
              <div className="min-w-0">
                <p className="truncate">
                  {[x.firstName, x.middleName, x.lastName].filter(Boolean).join(' ') || '—'}
                </p>
                <p className="text-xs text-muted-foreground">{x.phoneNumber}</p>
              </div>
            ),
          },
          {
            id: 'loan',
            header: t('cols.loan'),
            cell: (x) => (
              <Link
                href={`/admin/loans/${x.loanId}`}
                className="font-mono text-primary-text hover:underline"
              >
                {x.loanNumber}
              </Link>
            ),
          },
          {
            id: 'product',
            header: t('cols.product'),
            hideOnMobile: true,
            cell: (x) => `${x.product} · ${x.provider}`,
          },
          {
            id: 'approved',
            header: t('regulatory.approved'),
            align: 'end',
            cell: (x) => <Money value={x.approvedAmount} />,
          },
          {
            id: 'disbursed',
            header: t('cols.date'),
            hideOnMobile: true,
            cell: (x) => formatDate(x.disbursementDate, locale),
          },
          {
            id: 'outstanding',
            header: t('cols.outstanding'),
            align: 'end',
            cell: (x) => <Money value={x.outstanding} muted />,
          },
          { id: 'class', header: t('cols.class'), cell: (x) => x.classification },
          {
            id: 'cycle',
            header: t('regulatory.cycle'),
            align: 'end',
            hideOnMobile: true,
            cell: (x) => x.loanCycle,
          },
          {
            id: 'region',
            header: t('regulatory.region'),
            hideOnMobile: true,
            cell: (x) => x.region || '—',
          },
          ...r.documentTypes.map((d) => ({
            id: `doc-${d.id}`,
            header: d.name,
            hideOnMobile: true,
            cell: (x: Row) => x.documents[d.id] ?? '—',
          })),
        ];
        return (
          <DataTable
            tableId="lending-register"
            caption={t('tabs.regulatory')}
            columns={columns}
            data={r.rows}
            getRowId={(x) => x.loanId}
            labels={labels}
            pagination={{
              page: r.page,
              pageSize: r.pageSize,
              totalItems: r.total,
              totalPages: Math.max(1, Math.ceil(r.total / r.pageSize)),
              hasNextPage: r.page * r.pageSize < r.total,
              hasPreviousPage: r.page > 1,
            }}
            onPageChange={(p) => url.set({ page: p })}
            onPageSizeChange={(size) => url.set({ pageSize: size, page: null })}
            toolbar={
              <span className="flex w-full flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">{t('regulatory.help')}</span>
                <span className="flex items-center gap-2">
                  <input
                    aria-label={tc('search')}
                    className="h-[30px] rounded-control border border-border bg-surface px-2 text-sm"
                    placeholder={t('regulatory.search')}
                    defaultValue={url.get('q')}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter')
                        url.filter({ q: (e.target as HTMLInputElement).value });
                    }}
                  />
                  <Export report="regulatory" scope={scope} extra={{ q: url.get('q') }} />
                </span>
              </span>
            }
          />
        );
      }}
    </Loaded>
  );
}
