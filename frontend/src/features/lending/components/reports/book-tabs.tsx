'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { DataTableColumn } from '@/shared/ui/data-table';
import {
  useReportFundUtilization,
  useReportIncome,
  useReportPortfolio,
  useReportProducts,
} from '../../hooks/use-reports';
import { percentOf } from '../../lib/format';
import { LendingStatus } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';
import { Money } from '../shared/money';
import { providerScope, ReportExport, TotalMoney, type ReportScope } from './report-shared';

/** Adds a column of figures over every row (the providers on screen). */
const sumOf = <T,>(rows: readonly T[] | undefined, pick: (row: T) => number | null | undefined) =>
  (rows ?? []).reduce((total, row) => total + (pick(row) ?? 0), 0);

/** A totals row is worth showing once there are rows to add. */
const footerOf = <T,>(rows: readonly T[] | undefined, node: () => ReactNode) =>
  rows && rows.length > 1 ? node() : undefined;

/** The active book per provider today: outstanding, PAR, NPL borrowers, the fund's cash. */
export function PortfolioTab({ scope }: Readonly<{ scope: ReportScope }>) {
  const t = useTranslations('lending.reports');
  const book = { providerId: scope.providerId, unit: scope.unit };
  const rows = useReportPortfolio(book);
  type Row = NonNullable<typeof rows.data>[number];
  const data = rows.data;
  const sum = (pick: (r: Row) => number | null) => sumOf(data, pick);
  const money = (pick: (r: Row) => number | null) =>
    footerOf(data, () => <TotalMoney value={sum(pick)} />);
  const par = (pick: (r: Row) => number) =>
    footerOf(data, () =>
      percentOf(
        sum(pick),
        sum((r) => r.principal),
      ),
    );
  const columns: DataTableColumn<Row>[] = [
    {
      id: 'provider',
      header: t('cols.provider'),
      hideable: false,
      cell: (r) => r.providerName,
      footer: footerOf(data, () => t('total')),
    },
    {
      id: 'loans',
      header: t('cols.activeLoans'),
      align: 'end',
      cell: (r) => r.activeLoans,
      footer: footerOf(data, () => sum((r) => r.activeLoans)),
    },
    {
      id: 'principal',
      header: t('parts.principal'),
      align: 'end',
      cell: (r) => <Money value={r.principal} />,
      footer: money((r) => r.principal),
    },
    {
      id: 'outstanding',
      header: t('cols.outstanding'),
      align: 'end',
      cell: (r) => <Money value={r.totalOutstanding} strong />,
      footer: money((r) => r.totalOutstanding),
    },
    {
      id: 'overdue',
      header: t('cols.overdue'),
      align: 'end',
      cell: (r) => <Money value={r.overduePrincipal} muted />,
      footer: money((r) => r.overduePrincipal),
    },
    {
      id: 'par1',
      header: 'PAR 1+',
      align: 'end',
      cell: (r) => percentOf(r.par1, r.principal),
      footer: par((r) => r.par1),
    },
    {
      id: 'par30',
      header: 'PAR 30+',
      align: 'end',
      cell: (r) => percentOf(r.par30, r.principal),
      footer: par((r) => r.par30),
    },
    {
      id: 'par90',
      header: 'PAR 90+',
      align: 'end',
      cell: (r) => percentOf(r.par90, r.principal),
      footer: par((r) => r.par90),
    },
    {
      id: 'npl',
      header: t('cols.nplBorrowers'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => r.nplBorrowers,
      footer: footerOf(data, () => sum((r) => r.nplBorrowers)),
    },
    {
      id: 'cash',
      header: t('cols.cash'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => <Money value={r.cash} />,
      footer: money((r) => r.cash),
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
      actions={<ReportExport report="portfolio" query={book} />}
    />
  );
}

/** Income earned (the ledger, accrual basis) against collected (receipts), per provider. */
export function IncomeTab({ scope }: Readonly<{ scope: ReportScope }>) {
  const t = useTranslations('lending.reports');
  const query = providerScope(scope);
  const rows = useReportIncome(query);
  type Row = NonNullable<typeof rows.data>[number];
  const data = rows.data;
  const m = (
    key: keyof Row,
    extra: Partial<DataTableColumn<Row>> = {},
  ): Partial<DataTableColumn<Row>> => ({
    align: 'end',
    cell: (r) => <Money value={r[key] as number} muted />,
    footer: footerOf(data, () => <TotalMoney value={sumOf(data, (r) => r[key] as number)} />),
    ...extra,
  });
  const columns = [
    {
      id: 'provider',
      header: t('cols.provider'),
      hideable: false,
      cell: (r: Row) => r.providerName,
      footer: footerOf(data, () => t('total')),
    },
    { id: 'ie', header: t('income.interestEarned'), ...m('interestEarned') },
    { id: 'fe', header: t('income.feeEarned'), ...m('feeEarned') },
    { id: 'pe', header: t('income.penaltyEarned'), ...m('penaltyEarned') },
    { id: 'wo', header: t('income.writeOffs'), ...m('writeOffs') },
    {
      id: 'net',
      header: t('income.net'),
      ...m('netIncome', { cell: (r) => <Money value={r.netIncome} strong negative /> }),
    },
    {
      id: 'ic',
      header: t('income.interestCollected'),
      ...m('interestCollected', { hideOnMobile: true }),
    },
    { id: 'fc', header: t('income.feeCollected'), ...m('feeCollected', { hideOnMobile: true }) },
    {
      id: 'pc',
      header: t('income.penaltyCollected'),
      ...m('penaltyCollected', { hideOnMobile: true }),
    },
    { id: 'tch', header: t('income.taxCharged'), ...m('taxCharged', { hideOnMobile: true }) },
    { id: 'tco', header: t('income.taxCollected'), ...m('taxCollected', { hideOnMobile: true }) },
  ] as DataTableColumn<Row>[];
  return (
    <LendingTable
      caption={t('tabs.income')}
      query={rows}
      columns={columns}
      getRowId={(r) => r.providerId}
      actions={<ReportExport report="income" query={query} />}
    />
  );
}

/**
 * How much of each provider's fund is at work. The total weighs providers by
 * their funds: committed principal over everything they could lend.
 */
export function FundsTab({ scope }: Readonly<{ scope: ReportScope }>) {
  const t = useTranslations('lending.reports');
  const query = providerScope(scope);
  const rows = useReportFundUtilization(query);
  type Row = NonNullable<typeof rows.data>[number];
  const data = rows.data;
  const money = (pick: (r: Row) => number) =>
    footerOf(data, () => <TotalMoney value={sumOf(data, pick)} />);
  const committed = sumOf(data, (r) => r.principalOutstanding + r.reserved);
  const pool = sumOf(data, (r) => r.principalOutstanding + r.cash);
  const columns: DataTableColumn<Row>[] = [
    {
      id: 'provider',
      header: t('cols.provider'),
      hideable: false,
      cell: (r) => r.providerName,
      footer: footerOf(data, () => t('total')),
    },
    {
      id: 'capital',
      header: t('funds.capital'),
      align: 'end',
      cell: (r) => <Money value={r.capital} />,
      footer: money((r) => r.capital),
    },
    {
      id: 'cash',
      header: t('cols.cash'),
      align: 'end',
      cell: (r) => <Money value={r.cash} />,
      footer: money((r) => r.cash),
    },
    {
      id: 'reserved',
      header: t('funds.reserved'),
      align: 'end',
      cell: (r) => <Money value={r.reserved} muted />,
      footer: money((r) => r.reserved),
    },
    {
      id: 'available',
      header: t('funds.available'),
      align: 'end',
      cell: (r) => <Money value={r.available} strong />,
      footer: money((r) => r.available),
    },
    {
      id: 'outstanding',
      header: t('funds.principalOut'),
      align: 'end',
      cell: (r) => <Money value={r.principalOutstanding} />,
      footer: money((r) => r.principalOutstanding),
    },
    {
      id: 'utilization',
      header: t('funds.utilization'),
      align: 'end',
      cell: (r) => (r.utilization === null ? '—' : `${(r.utilization * 100).toFixed(1)}%`),
      footer: footerOf(data, () => percentOf(committed, pool)),
    },
    {
      id: 'disbursed',
      header: t('funds.disbursed'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => <Money value={r.disbursed} muted />,
      footer: money((r) => r.disbursed),
    },
    {
      id: 'recovered',
      header: t('funds.recovered'),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => <Money value={r.principalRecovered} muted />,
      footer: money((r) => r.principalRecovered),
    },
  ];
  return (
    <LendingTable
      caption={t('tabs.funds')}
      query={rows}
      columns={columns}
      getRowId={(r) => r.providerId}
      actions={<ReportExport report="fund-utilization" query={query} />}
    />
  );
}

/** How each product's loans are doing today, and what it has paid out so far. */
export function ProductsTab({ scope }: Readonly<{ scope: ReportScope }>) {
  const t = useTranslations('lending.reports');
  const book = { providerId: scope.providerId, unit: scope.unit };
  const rows = useReportProducts(book);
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
      actions={<ReportExport report="products" query={book} />}
    />
  );
}
