'use client';

import { Landmark, ListChecks, TriangleAlert, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { ApiSchemas } from '@/shared/api';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/menu';
import { PageHeader } from '@/shared/ui/page-header';
import { StatStrip } from '@/shared/ui/stat-strip';
import { useMoney } from '../../hooks/use-money';
import { useRepayments, useRepaymentTotals } from '../../hooks/use-servicing';
import { useUrlState } from '../../hooks/use-url-state';
import { isoToday } from '../../lib/format';
import { BorrowerCell } from '../shared/borrower-cell';
import { DateRangeFilter, rangeOf } from '../shared/date-range-filter';
import { FilterSelect } from '../shared/filter-select';
import { LendingStatus, useStatusLabel } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';
import { Money } from '../shared/money';
import { UnbookedPayments } from './unbooked-payments';

type Row = ApiSchemas['LendingRepaymentRow'];

const CHANNELS = ['SUPERAPP', 'MANUAL', 'TEST'] as const;
const STATUSES = ['POSTED', 'FAILED', 'REVERSED'] as const;

/** Money received in a period, and the wallet payments whose money is not on a loan yet. */
export function RepaymentsPage() {
  const t = useTranslations('lending.repayments');
  const url = useUrlState();
  const tab = url.get('tab') === 'unbooked' ? 'unbooked' : 'received';
  return (
    <>
      <PageHeader icon={<Landmark />} title={t('title')} description={t('description')} />
      <Tabs
        value={tab}
        onValueChange={(next) =>
          url.filter({ tab: next === 'unbooked' ? next : null, status: null, q: null })
        }
      >
        <TabsList className="mb-4">
          <TabsTrigger value="received">{t('tabs.received')}</TabsTrigger>
          <TabsTrigger value="unbooked">{t('tabs.unbooked')}</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === 'unbooked' ? <UnbookedPayments /> : <ReceivedPayments />}
    </>
  );
}

/** Posted receipts, reversals, and wallet payments that failed. */
function ReceivedPayments() {
  const t = useTranslations('lending.repayments');
  const tf = useTranslations('lending.fields');
  const tc = useTranslations('common');
  const locale = useLocale();
  const money = useMoney();
  const url = useUrlState();
  const statusLabel = useStatusLabel();
  const defaults = { from: isoToday(-30), to: isoToday() };
  const range = rangeOf(url, defaults);
  const repayments = useRepayments({
    ...range,
    channel: url.get('channel'),
    status: url.get('status'),
    page: url.page,
    pageSize: url.pageSize,
  });
  const totals = useRepaymentTotals(range);

  const columns: DataTableColumn<Row>[] = [
    {
      id: 'receipt',
      header: tf('receipt'),
      hideable: false,
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-mono font-semibold">{r.receiptNo ?? '—'}</p>
          <p className="text-xs text-muted-foreground">{formatDateTime(r.at, locale)}</p>
        </div>
      ),
    },
    {
      id: 'loan',
      header: tf('loan'),
      cell: (r) => (
        <div className="min-w-0">
          <Link
            href={`/admin/loans/${r.loan.id}`}
            className="font-mono text-primary-text hover:underline"
          >
            {r.loan.loanNumber}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{r.loan.providerName}</p>
        </div>
      ),
    },
    {
      id: 'borrower',
      header: tf('borrower'),
      hideOnMobile: true,
      cell: (r) => <BorrowerCell borrower={r.loan.borrower} />,
    },
    {
      id: 'valueDate',
      header: tf('valueDate'),
      hideOnMobile: true,
      cell: (r) => formatDate(r.valueDate, locale),
    },
    {
      id: 'channel',
      header: tf('channel'),
      cell: (r) => (
        <div className="min-w-0">
          <p>{t(`channel.${r.channel}`)}</p>
          {r.reference ? (
            <p className="truncate font-mono text-xs text-muted-foreground">{r.reference}</p>
          ) : null}
        </div>
      ),
    },
    {
      id: 'amount',
      header: tf('amount'),
      align: 'end',
      cell: (r) => <Money value={r.amount} strong />,
    },
    {
      id: 'allocation',
      header: t('allocation'),
      hideOnMobile: true,
      className: 'text-xs text-muted-foreground',
      cell: (r) =>
        r.portions
          ? [
              [tf('principal'), r.portions.principal],
              [tf('interest'), r.portions.interest],
              [tf('fees'), r.portions.fee],
              [tf('penalties'), r.portions.penalty],
              [tf('tax'), r.portions.tax],
              [t('excess'), r.portions.excess],
            ]
              .filter(([, value]) => Number(value) > 0)
              .map(([label, value]) => `${label} ${money(Number(value))}`)
              .join(' · ') || '—'
          : (r.note ?? '—'),
    },
    {
      id: 'status',
      header: tf('status'),
      width: 140,
      cell: (r) => <LendingStatus status={r.status} />,
    },
  ];

  return (
    <>
      <StatStrip
        className="mb-4"
        items={[
          {
            id: 'posted',
            label: t('totals.posted'),
            value: money(totals.data?.posted),
            icon: <Wallet />,
            tone: 'success',
          },
          {
            id: 'count',
            label: t('totals.count'),
            value: totals.data?.repaymentCount ?? '—',
            icon: <ListChecks />,
          },
          {
            id: 'failed',
            label: t('totals.failed'),
            value: totals.data?.failedCount ?? '—',
            icon: <TriangleAlert />,
            tone: totals.data?.failedCount ? 'danger' : undefined,
          },
        ]}
      />
      <LendingTable
        tableId="lending-repayments"
        caption={t('title')}
        query={repayments}
        url={url}
        columns={columns}
        getRowId={(r) => r.id}
        emptyTitle={t('empty')}
        filters={
          <>
            <DateRangeFilter url={url} defaults={defaults} />
            <FilterSelect
              label={tf('channel')}
              value={url.get('channel')}
              onChange={(channel) => url.filter({ channel })}
              allLabel={t('allChannels')}
              options={CHANNELS.map((c) => ({ value: c, label: t(`channel.${c}`) }))}
            />
            <FilterSelect
              label={tf('status')}
              value={url.get('status')}
              onChange={(status) => url.filter({ status })}
              allLabel={tc('all')}
              options={STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
            />
          </>
        }
      />
    </>
  );
}
