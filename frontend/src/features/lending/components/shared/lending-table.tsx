'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { Paginated } from '@/shared/types';
import {
  DataTable,
  DataTableToolbar,
  TableSearch,
  type DataTableColumn,
  type DataTableExpansion,
} from '@/shared/ui/data-table';
import { useDataTableLabels } from '@/shared/ui/data-table-labels';
import { EmptyState } from '@/shared/ui/feedback';
import { RefreshButton } from '@/shared/ui/row-actions';
import type { UrlState } from '../../hooks/use-url-state';
import { QueryError } from './query-error';

interface QueryLike<T> {
  data: T | undefined;
  isPending: boolean;
  isFetching: boolean;
  error: unknown;
  refetch: () => unknown;
}

/**
 * The lending lists: AppCore's DataTable with what every one of them repeats
 * wired once — translated labels, the error and empty states, a refresh
 * button, and search and paging kept in the URL.
 *
 *   <LendingTable caption={t('title')} query={loans} url={url} columns={columns}
 *                 getRowId={(l) => l.id} search={t('search')} filters={…} />
 *
 * `query` is a server-paged list (useLendingPage) or a plain array
 * (useLendingData) for the short lists the backend returns whole.
 */
export function LendingTable<T>({
  caption,
  query,
  url,
  columns,
  getRowId,
  search,
  filters,
  actions,
  emptyTitle,
  emptyDescription,
  emptyAction,
  onRowClick,
  selectedId,
  rowActions,
  expansion,
  tableId,
}: Readonly<{
  caption: string;
  query: QueryLike<Paginated<T> | T[]>;
  /** URL state: search in `q`, paging in `page` / `pageSize`. Omit for a table without them. */
  url?: UrlState;
  columns: DataTableColumn<T>[];
  getRowId: (row: T) => string;
  /** Placeholder of the search box (shown only when given). */
  search?: string;
  filters?: ReactNode;
  actions?: ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  onRowClick?: (row: T) => void;
  selectedId?: string | null;
  rowActions?: (row: T) => ReactNode;
  expansion?: DataTableExpansion<T>;
  tableId?: string;
}>) {
  const tc = useTranslations('common');
  const labels = useDataTableLabels();
  const data = query.data;
  const paged = data && !Array.isArray(data) ? data : null;
  const rows: T[] = Array.isArray(data) ? data : (paged?.items ?? []);

  return (
    <DataTable
      caption={caption}
      tableId={tableId}
      columns={columns}
      data={rows}
      getRowId={getRowId}
      labels={labels}
      loading={query.isPending}
      onRowClick={onRowClick}
      selectedId={selectedId}
      rowActions={rowActions}
      expansion={expansion}
      pagination={paged?.pagination}
      onPageChange={url ? (page) => url.set({ page }) : undefined}
      onPageSizeChange={url ? (pageSize) => url.set({ pageSize, page: null }) : undefined}
      emptyAction={emptyAction}
      emptyState={
        emptyTitle ? (
          <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
        ) : undefined
      }
      error={
        query.error ? <QueryError error={query.error} onRetry={() => query.refetch()} /> : undefined
      }
      toolbar={
        <DataTableToolbar
          search={
            search && url ? (
              <TableSearch
                value={url.get('q')}
                onChange={(q) => url.filter({ q })}
                placeholder={search}
                label={tc('search')}
              />
            ) : undefined
          }
          filters={filters}
          actions={
            <>
              {actions}
              <RefreshButton
                busy={query.isFetching}
                onClick={() => query.refetch()}
                label={tc('refresh')}
                busyLabel={tc('refreshing')}
              />
            </>
          }
        />
      }
    />
  );
}
