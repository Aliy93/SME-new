import Link from 'next/link';
import { dayToIso } from '@/features/lending/lib/business-date';
import { NBE_CLASSES, reportPeriods } from '@/features/lending/lib/report-helpers';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import { FilterBar } from '@/features/lending/components/admin/data-shell';
import {
  FilterSubmit,
  SelectFilter,
  TextFilter,
} from '@/features/lending/components/admin/filters';
import { Button } from '@/features/lending/components/ui/button';
import { cn } from '@/features/lending/lib/utils';
import { OverviewTab } from './overview-tab';
import { PortfolioTab } from './portfolio-tab';
import { AgingTab } from './aging-tab';
import { CollectionsTab } from './collections-tab';
import { IncomeTab } from './income-tab';
import { DisbursementsTab } from './disbursements-tab';
import { FundUtilizationTab } from './fund-utilization-tab';
import { RegulatoryTab } from './regulatory-tab';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Reports' };

/** The longest range any report accepts, as the CSV export enforces. */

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

export default async function ReportsPage(props: LendingPageProps) {
  const {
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
  } = await loadView('admin', 'reports', props);
  const href = (values: Record<string, string | undefined>) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) if (value) search.set(key, value);
    return `/admin/reports?${search.toString()}`;
  };
  return (
    <>
      <PageHeader
        title="Reports"
        description="Computed from the ledger and the loan book. Income is shown both as earned (accrual) and as collected (cash)."
        actions={
          tab!.exports.length > 0
            ? tab!.exports.map((e) => (
                <Button key={e.report} asChild variant="outline" size="sm">
                  <a
                    href={`/api/admin/reports/export?report=${e.report}&${exportQuery.toString()}`}
                  >
                    {e.label}
                  </a>
                </Button>
              ))
            : undefined
        }
      />
      <nav className="mb-4 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.key}
            href={href({ tab: t.key, ...scope, ...(t.ranged ? explicitRange : {}) })}
            className={cn(
              'rounded-full border px-3 py-1 text-sm font-medium',
              t.key === tab!.key
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-surface hover:bg-surface-muted',
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <FilterBar>
        <input type="hidden" name="tab" value={tab!.key} />
        {!user.providerId && (
          <SelectFilter
            name="providerId"
            label="Provider"
            value={providerId ?? undefined}
            allLabel="All providers"
            options={providers.map((p) => ({ value: p.id, label: p.name }))}
          />
        )}
        {tab!.ranged && (
          <>
            <TextFilter name="from" label="From" type="date" value={range.from} />
            <TextFilter name="to" label="To" type="date" value={range.to} />
          </>
        )}
        {tab!.searchable && (
          <TextFilter
            name="q"
            label="Search"
            value={q}
            placeholder="Name, phone, loan no. or account"
          />
        )}
        {tab!.key === 'aging' && (
          <SelectFilter
            name="class"
            label="Borrower class"
            value={classification ?? undefined}
            allLabel="Any past due"
            options={NBE_CLASSES.map((c) => ({ value: c.key, label: `${c.label} (${c.range})` }))}
          />
        )}
        <FilterSubmit />
      </FilterBar>
      {tab!.ranged && (
        <div className="-mt-2 mb-4 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="mr-1 text-muted-foreground">Period:</span>
          {reportPeriods(T).map((p) => {
            const active = p.from === from && p.to === to;
            return (
              <Link
                key={p.key}
                href={href({
                  tab: tab!.key,
                  ...scope,
                  from: dayToIso(p.from),
                  to: dayToIso(p.to),
                  q,
                })}
                aria-current={active ? 'true' : undefined}
                className={cn(
                  'rounded-md border px-2 py-1 font-medium',
                  active
                    ? 'border-primary bg-primary/10 text-foreground'
                    : 'border-border bg-surface text-muted-foreground hover:bg-surface-muted hover:text-foreground',
                )}
              >
                {p.label}
              </Link>
            );
          })}
        </div>
      )}

      {tab!.key === 'overview' && (
        <OverviewTab providerId={providerId} from={from} to={to} currency={currency} />
      )}
      {tab!.key === 'portfolio' && <PortfolioTab providerId={providerId} currency={currency} />}
      {tab!.key === 'aging' && (
        <AgingTab
          providerId={providerId}
          currency={currency}
          classification={classification}
          q={q}
          page={page}
          pagerParams={viewParams}
        />
      )}
      {tab!.key === 'collections' && (
        <CollectionsTab providerId={providerId} from={from} to={to} currency={currency} />
      )}
      {tab!.key === 'income' && (
        <IncomeTab providerId={providerId} from={from} to={to} currency={currency} />
      )}
      {tab!.key === 'disbursements' && (
        <DisbursementsTab providerId={providerId} from={from} to={to} />
      )}
      {tab!.key === 'funds' && (
        <FundUtilizationTab providerId={providerId} from={from} to={to} currency={currency} />
      )}
      {tab!.key === 'regulatory' && (
        <RegulatoryTab
          providerId={providerId}
          from={from}
          to={to}
          currency={currency}
          q={q}
          page={page}
          pagerParams={viewParams}
        />
      )}
    </>
  );
}
