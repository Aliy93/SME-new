'use client';

import { BarChart3 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PageSkeleton } from '@/shared/ui/feedback';
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/menu';
import { PageHeader } from '@/shared/ui/page-header';
import { useReportOptions } from '../../hooks/use-reports';
import { useUrlState } from '../../hooks/use-url-state';
import { QueryError } from '../shared/query-error';
import { AgingTab } from './aging-tab';
import { FundsTab, IncomeTab, PortfolioTab, ProductsTab } from './book-tabs';
import { CollectionsTab } from './collections-tab';
import { LoansTab } from './loans-tab';
import { OverviewTab } from './overview-tab';
import { DisbursementsTab, RepaymentsTab } from './payout-tabs';
import { periodRange, readPeriod } from './report-period';
import { RegisterTab } from './register-tab';
import type { ReportScope } from './report-shared';
import { ReportSummary } from './report-summary';
import { ReportToolbar, unitChoices } from './report-toolbar';
import { WorkbookButton } from './workbook-dialog';

/**
 * The tabs, in the order the pilot's business team reads them, then the ones
 * this platform adds. `search`: the tab takes the search box; `fund`: drawn
 * from a provider's accounts, which have no branches; `today`: a snapshot of
 * the book, which the period does not change.
 */
const TABS = [
  { key: 'overview' },
  { key: 'loans', search: true },
  { key: 'disbursements', search: true },
  { key: 'repayments', search: true },
  { key: 'collections' },
  { key: 'funds', fund: true },
  { key: 'aging', search: true, today: true },
  { key: 'regulatory', search: true },
  { key: 'portfolio', today: true },
  { key: 'income', fund: true },
  { key: 'products', today: true },
] as const satisfies ReadonlyArray<{
  key: string;
  search?: boolean;
  fund?: boolean;
  today?: boolean;
}>;

/** Filters that belong to the tab they were set on; the period, provider, branch and search stay. */
const TAB_FILTERS = {
  page: null,
  sort: null,
  standing: null,
  outcome: null,
  channel: null,
  status: null,
  class: null,
};

/**
 * Management, regulatory and accounting reports for one period, provider and
 * branch: the figures above every tab, then each report with its own export,
 * and every report at once as a workbook. The whole view lives in the URL.
 */
export function ReportsPage() {
  const t = useTranslations('lending.reports');
  const url = useUrlState();
  const options = useReportOptions();

  if (options.isPending) return <PageSkeleton />;
  if (options.error || !options.data)
    return <QueryError error={options.error} onRetry={() => options.refetch()} />;
  const o = options.data;

  const units = unitChoices(o, (name) => name);
  const unit = units.some((u) => u.value === url.get('unit')) ? url.get('unit') : '';
  // What has no branch is for staff of every branch, with no branch chosen.
  const everyBranch = o.everyBranch && !unit;
  const tabs = TABS.filter((x) => everyBranch || !('fund' in x));
  const tab = tabs.find((x) => x.key === url.get('tab')) ?? tabs[0]!;
  const period = readPeriod(url.get, o.businessDate);
  const range = periodRange(period, o.businessDate, o.firstDay);
  const providerId = o.providers.some((p) => p.id === url.get('providerId'))
    ? url.get('providerId')
    : '';
  const scope: ReportScope = { providerId, unit, from: range.from, to: range.to };

  return (
    <>
      <PageHeader
        icon={<BarChart3 />}
        title={t('title')}
        description={t('description')}
        actions={
          <WorkbookButton scope={scope} q={url.get('q')} tab={tab.key} everyBranch={everyBranch} />
        }
      />
      <ReportToolbar
        url={url}
        options={o}
        period={period}
        range={range}
        searchable={'search' in tab ? t('filters.search') : undefined}
      />
      {tab.key === 'overview' ? null : <ReportSummary scope={scope} />}
      <Tabs
        value={tab.key}
        onValueChange={(next) =>
          url.set({ ...TAB_FILTERS, tab: next === 'overview' ? null : next })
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
      {'today' in tab ? (
        <p className="-mt-2 mb-3 text-xs text-muted-foreground">{t('snapshot')}</p>
      ) : null}
      {tab.key === 'overview' ? <OverviewTab scope={scope} /> : null}
      {tab.key === 'loans' ? <LoansTab scope={scope} url={url} /> : null}
      {tab.key === 'disbursements' ? <DisbursementsTab scope={scope} url={url} /> : null}
      {tab.key === 'repayments' ? <RepaymentsTab scope={scope} url={url} /> : null}
      {tab.key === 'collections' ? <CollectionsTab scope={scope} url={url} /> : null}
      {tab.key === 'funds' ? <FundsTab scope={scope} /> : null}
      {tab.key === 'aging' ? <AgingTab scope={scope} url={url} /> : null}
      {tab.key === 'regulatory' ? <RegisterTab scope={scope} url={url} /> : null}
      {tab.key === 'portfolio' ? <PortfolioTab scope={scope} /> : null}
      {tab.key === 'income' ? <IncomeTab scope={scope} /> : null}
      {tab.key === 'products' ? <ProductsTab scope={scope} /> : null}
    </>
  );
}
