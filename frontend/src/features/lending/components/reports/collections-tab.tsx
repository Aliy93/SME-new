'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatDate } from '@/shared/lib/format';
import { DataTable, type DataTableColumn } from '@/shared/ui/data-table';
import { useDataTableLabels } from '@/shared/ui/data-table-labels';
import { EmptyState } from '@/shared/ui/feedback';
import { useMoney } from '../../hooks/use-money';
import { useReportCollections } from '../../hooks/use-reports';
import type { UrlState } from '../../hooks/use-url-state';
import { Money } from '../shared/money';
import { Section } from '../shared/section';
import {
  Loaded,
  ReportExport,
  TotalMoney,
  useReportPaging,
  type ReportScope,
} from './report-shared';

const PORTIONS = ['principal', 'interest', 'fee', 'penalty', 'tax', 'excess'] as const;

/**
 * Receipts per provider and value date, latest first, each next to the
 * principal the provider's loans still owed at the end of that day (from the
 * ledger). The totals row adds up the money of the whole period; balances are
 * as of a day. Paged on screen: "all time" can run to many days.
 */
export function CollectionsTab({ scope, url }: Readonly<{ scope: ReportScope; url: UrlState }>) {
  const t = useTranslations('lending.reports');
  const locale = useLocale();
  const money = useMoney();
  const labels = useDataTableLabels();
  const report = useReportCollections({ ...scope });
  const paging = useReportPaging(url);

  return (
    <Loaded query={report}>
      {(c) => {
        type Row = (typeof c.rows)[number];
        const providers = new Set(c.rows.map((r) => r.providerId)).size;
        const columns: DataTableColumn<Row>[] = [
          {
            id: 'date',
            header: t('cols.date'),
            hideable: false,
            className: 'whitespace-nowrap',
            cell: (r) =>
              formatDate(`${r.date}T00:00:00Z`, locale, { dateStyle: 'medium', timeZone: 'UTC' }),
            footer: t('total'),
          },
          ...(providers > 1
            ? [
                {
                  id: 'provider',
                  header: t('cols.provider'),
                  cell: (r: Row) => r.providerName,
                } satisfies DataTableColumn<Row>,
              ]
            : []),
          {
            id: 'receipts',
            header: t('cols.receipts'),
            align: 'end',
            cell: (r) => r.receipts,
            footer: c.total.receipts,
          },
          {
            id: 'amount',
            header: t('cols.amount'),
            align: 'end',
            cell: (r) => <Money value={r.amount} strong />,
            footer: <TotalMoney value={c.total.amount} />,
          },
          ...PORTIONS.map((key): DataTableColumn<Row> => ({
            id: key,
            header: t(`parts.${key}`),
            align: 'end',
            hideOnMobile: key !== 'principal',
            cell: (r) => <Money value={r[key]} muted />,
            footer: <TotalMoney value={c.total[key]} />,
          })),
          {
            id: 'outstanding',
            header: t('collections.outstanding'),
            align: 'end',
            cell: (r) => <Money value={r.outstandingPrincipal} />,
            footer: '',
          },
          {
            id: 'loans',
            header: t('collections.outstandingLoans'),
            align: 'end',
            hideOnMobile: true,
            cell: (r) => <span className="tabular">{r.outstandingLoans}</span>,
            footer: '',
          },
        ];
        const channels = Object.entries(c.byChannel).map(([channel, v]) =>
          t('collections.channel', {
            channel: t.has(`repayments.channels.${channel}`)
              ? t(`repayments.channels.${channel}`)
              : channel,
            receipts: v.receipts,
            amount: money(v.amount),
          }),
        );
        return (
          <Section
            title={t('tabs.collections')}
            description={channels.join(' · ') || t('collections.none')}
            actions={<ReportExport report="collections" query={{ ...scope }} />}
            flush
          >
            <DataTable
              tableId="lending-report-collections"
              caption={t('tabs.collections')}
              columns={columns}
              data={c.rows.slice(
                (paging.page - 1) * paging.pageSize,
                paging.page * paging.pageSize,
              )}
              pagination={paging.pagination(c.rows.length)}
              onPageChange={paging.onPageChange}
              onPageSizeChange={paging.onPageSizeChange}
              getRowId={(r) => `${r.providerId}:${r.date}`}
              labels={labels}
              emptyState={<EmptyState title={t('collections.none')} />}
            />
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
              {t('collections.outstandingHelp')}
            </p>
          </Section>
        );
      }}
    </Loaded>
  );
}
