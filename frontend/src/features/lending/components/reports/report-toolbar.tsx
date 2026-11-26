'use client';

import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { formatDate } from '@/shared/lib/format';
import { Input, Label } from '@/shared/ui/input';
import { RefreshButton } from '@/shared/ui/row-actions';
import { TableSearch } from '@/shared/ui/table-search';
import type { UrlState } from '../../hooks/use-url-state';
import { FilterSelect } from '../shared/filter-select';
import {
  periodQuery,
  pickableMonths,
  PERIODS,
  type DayRange,
  type PeriodKey,
  type PeriodState,
} from './report-period';

export interface ReportOptions {
  businessDate: string;
  firstDay: string | null;
  providers: Array<{ id: string; name: string }>;
  everyBranch: boolean;
  branches: Array<{ code: string; name: string; district: string | null; active: boolean }>;
  districts: Array<{ code: string; name: string }>;
}

/** The branches and districts a person may narrow reports to, as `BRANCH:code` / `DISTRICT:code`. */
export function unitChoices(options: ReportOptions, districtLabel: (name: string) => string) {
  return [
    ...options.districts.map((d) => ({
      value: `DISTRICT:${d.code}`,
      label: districtLabel(d.name),
    })),
    ...options.branches.map((b) => ({ value: `BRANCH:${b.code}`, label: `${b.name} (${b.code})` })),
  ];
}

const isReportQuery = (key: readonly unknown[]) =>
  key[0] === 'lending' && typeof key[1] === 'string' && key[1].startsWith('/reports');

/**
 * The filters every report shares: the period, the provider, a branch or
 * district, and the search. All of them live in the URL, so a view can be
 * shared and survives a reload; changing one goes back to the first page.
 */
export function ReportToolbar({
  url,
  options,
  period,
  range,
  searchable,
}: Readonly<{
  url: UrlState;
  options: ReportOptions;
  period: PeriodState;
  range: DayRange;
  /** Placeholder of the search box; none on a report that has no search. */
  searchable?: string;
}>) {
  const t = useTranslations('lending.reports');
  const tf = useTranslations('lending.fields');
  const tc = useTranslations('common');
  const locale = useLocale();
  const qc = useQueryClient();
  const fetching = useIsFetching({ predicate: (q) => isReportQuery(q.queryKey) }) > 0;
  const units = unitChoices(options, (name) => t('filters.district', { name }));
  const monthLabel = (month: string) =>
    formatDate(`${month}-01T00:00:00Z`, locale, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });

  const choose = (next: PeriodKey) =>
    url.filter(
      periodQuery({
        period: next,
        month: period.month,
        // A custom range starts from the period on screen.
        from: next === 'custom' ? range.from : undefined,
        to: next === 'custom' ? range.to : undefined,
      }),
    );

  return (
    <div className="mb-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <FilterSelect
          label={t('period.label')}
          value={period.period}
          onChange={(next) => choose(next as PeriodKey)}
          options={PERIODS.map((p) => ({ value: p, label: t(`period.${p}`) }))}
          className="w-44"
        />
        {period.period === 'pickMonth' ? (
          <FilterSelect
            label={t('period.monthPicker')}
            value={period.month}
            onChange={(month) => url.filter(periodQuery({ period: 'pickMonth', month }))}
            options={pickableMonths(options.businessDate, options.firstDay).map((m) => ({
              value: m,
              label: monthLabel(m),
            }))}
            className="w-44"
          />
        ) : null}
        {period.period === 'custom' ? (
          <span className="flex flex-wrap items-center gap-2">
            <Label htmlFor="report-from" className="text-xs">
              {tf('from')}
            </Label>
            <Input
              id="report-from"
              type="date"
              className="h-[30px] w-36"
              value={range.from}
              max={options.businessDate}
              onChange={(e) =>
                e.target.value &&
                url.filter(periodQuery({ period: 'custom', from: e.target.value, to: range.to }))
              }
            />
            <Label htmlFor="report-to" className="text-xs">
              {tf('to')}
            </Label>
            <Input
              id="report-to"
              type="date"
              className="h-[30px] w-36"
              value={range.to}
              min={range.from}
              max={options.businessDate}
              onChange={(e) =>
                e.target.value &&
                url.filter(periodQuery({ period: 'custom', from: range.from, to: e.target.value }))
              }
            />
          </span>
        ) : null}
        {options.providers.length > 0 ? (
          <FilterSelect
            label={tf('provider')}
            value={url.get('providerId')}
            onChange={(providerId) => url.filter({ providerId })}
            allLabel={tf('allProviders')}
            options={options.providers.map((p) => ({ value: p.id, label: p.name }))}
            className="w-52"
          />
        ) : null}
        {units.length > 1 ? (
          <FilterSelect
            label={t('filters.unit')}
            value={units.some((u) => u.value === url.get('unit')) ? url.get('unit') : ''}
            onChange={(unit) => url.filter({ unit })}
            allLabel={t('filters.allUnits')}
            options={units}
            className="w-60"
          />
        ) : null}
        <span className="ms-auto">
          <RefreshButton
            busy={fetching}
            onClick={() =>
              void qc.invalidateQueries({ predicate: (q) => isReportQuery(q.queryKey) })
            }
            label={tc('refresh')}
            busyLabel={tc('refreshing')}
          />
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {t('period.showing', {
            from: formatDate(`${range.from}T00:00:00Z`, locale, {
              dateStyle: 'medium',
              timeZone: 'UTC',
            }),
            to: formatDate(`${range.to}T00:00:00Z`, locale, {
              dateStyle: 'medium',
              timeZone: 'UTC',
            }),
          })}
        </p>
        {searchable ? (
          <TableSearch
            value={url.get('q')}
            onChange={(q) => url.filter({ q })}
            placeholder={searchable}
            label={tc('search')}
            className="w-full sm:w-80"
          />
        ) : null}
      </div>
    </div>
  );
}
