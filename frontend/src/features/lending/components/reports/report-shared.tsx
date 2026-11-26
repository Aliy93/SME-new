'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { PaginationMeta, SortState } from '@/shared/types';
import { StatusBadge, type BadgeTone } from '@/shared/ui/badge';
import { DataTable, DataTableToolbar, type DataTableColumn } from '@/shared/ui/data-table';
import { useDataTableLabels } from '@/shared/ui/data-table-labels';
import { EmptyState, PageSkeleton } from '@/shared/ui/feedback';
import type { UrlState } from '../../hooks/use-url-state';
import { ExportMenu } from '../shared/export-menu';
import { Money } from '../shared/money';
import { QueryError } from '../shared/query-error';

/**
 * What every report tab shares: the scope it is asked for, its loading and
 * error states, its export, and server-side paging and order kept in the URL.
 */

/** Whose loans and which days: what every report is asked for. */
export interface ReportScope {
  providerId: string;
  /** One branch or district (`BRANCH:code`, `DISTRICT:code`); '' for all the person sees. */
  unit: string;
  from: string;
  to: string;
}

/** The scope of the reports drawn from a provider's accounts, which have no branches. */
export const providerScope = (scope: ReportScope) => ({
  providerId: scope.providerId,
  from: scope.from,
  to: scope.to,
});

/** A query's loading and error states around its content. */
export function Loaded<T>({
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

/** The report as Excel or CSV, with the filters on screen. */
export function ReportExport({
  report,
  query,
  label,
}: Readonly<{ report: string; query: Record<string, string>; label?: string }>) {
  const t = useTranslations('lending.reports.exports');
  return (
    <ExportMenu path="/reports/export" query={{ report, ...query }} fallbackName={report}>
      {label ?? t('button')}
    </ExportMenu>
  );
}

/**
 * Server paging and order of a report tab, from the URL: `sort` is
 * `field:dir` among the report's own columns (column ids are those fields).
 */
export function useReportPaging(url: UrlState) {
  const [field, direction] = url.get('sort').split(':');
  const sort: SortState[] =
    field && (direction === 'asc' || direction === 'desc') ? [{ field, direction }] : [];
  return {
    page: url.page,
    pageSize: url.pageSize,
    sortParam: url.get('sort'),
    sort,
    onSortChange: (next: SortState[]) =>
      url.set({ sort: next[0] ? `${next[0].field}:${next[0].direction}` : null, page: null }),
    pagination: (total: number): PaginationMeta => ({
      page: url.page,
      pageSize: url.pageSize,
      totalItems: total,
      totalPages: Math.max(1, Math.ceil(total / url.pageSize)),
      hasNextPage: url.page * url.pageSize < total,
      hasPreviousPage: url.page > 1,
    }),
    onPageChange: (page: number) => url.set({ page }),
    onPageSizeChange: (pageSize: number) => url.set({ pageSize, page: null }),
  };
}

const STANDING_TONES: Record<string, BadgeTone> = {
  CURRENT: 'success',
  OVERDUE: 'warning',
  NPL: 'danger',
  PAID_OFF: 'info',
  WRITTEN_OFF: 'neutral',
};

/** Where a loan stands: current, overdue, non-performing, paid off or written off. */
export function StandingBadge({ standing }: Readonly<{ standing: string | null }>) {
  const t = useTranslations('lending.reports.standing');
  if (!standing) return <span className="text-muted-foreground">—</span>;
  return <StatusBadge status={standing} map={STANDING_TONES} label={t(standing)} />;
}

const OUTCOME_TONES: Record<string, BadgeTone> = {
  PAID_OUT: 'success',
  FAILED: 'danger',
  AWAITING: 'warning',
  RETURNED: 'neutral',
};

/** How a loan's payout ended. */
export function OutcomeBadge({ outcome }: Readonly<{ outcome: string }>) {
  const t = useTranslations('lending.reports.outcome');
  return <StatusBadge status={outcome} map={OUTCOME_TONES} label={t(outcome)} />;
}

/** A totals cell: an amount over every page of the report, not only this one. */
export function TotalMoney({ value }: Readonly<{ value: number | null | undefined }>) {
  return <Money value={value} strong />;
}

interface PageQuery<T> {
  data: { rows: T[]; total: number } | undefined;
  isPending: boolean;
  error: unknown;
  refetch: () => unknown;
}

/**
 * A report of many rows, paged and ordered by the server: the order and page
 * live in the URL, and the totals row (column footers) covers every page.
 */
export function ReportTable<T>({
  caption,
  tableId,
  query,
  url,
  columns,
  getRowId,
  filters,
  actions,
  emptyTitle,
}: Readonly<{
  caption: string;
  tableId: string;
  query: PageQuery<T>;
  url: UrlState;
  columns: DataTableColumn<T>[];
  getRowId: (row: T) => string;
  filters?: ReactNode;
  actions?: ReactNode;
  emptyTitle: string;
}>) {
  const labels = useDataTableLabels();
  const paging = useReportPaging(url);
  return (
    <DataTable
      tableId={tableId}
      caption={caption}
      columns={columns}
      data={query.data?.rows ?? []}
      getRowId={getRowId}
      labels={labels}
      loading={query.isPending}
      error={
        query.error ? <QueryError error={query.error} onRetry={() => query.refetch()} /> : undefined
      }
      sort={paging.sort}
      onSortChange={paging.onSortChange}
      pagination={query.data ? paging.pagination(query.data.total) : undefined}
      onPageChange={paging.onPageChange}
      onPageSizeChange={paging.onPageSizeChange}
      emptyState={<EmptyState title={emptyTitle} />}
      toolbar={<DataTableToolbar filters={filters} actions={actions} />}
    />
  );
}
