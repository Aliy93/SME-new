'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { formatDate } from '@/shared/lib/format';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { useReportLoans } from '../../hooks/use-reports';
import type { UrlState } from '../../hooks/use-url-state';
import { BorrowerCell } from '../shared/borrower-cell';
import { FilterSelect } from '../shared/filter-select';
import { Money } from '../shared/money';
import {
  ReportExport,
  ReportTable,
  StandingBadge,
  TotalMoney,
  useReportPaging,
  type ReportScope,
} from './report-shared';

const STANDINGS = ['CURRENT', 'OVERDUE', 'NPL', 'PAID_OFF', 'WRITTEN_OFF'] as const;
const PARTS = ['interest', 'fee', 'penalty', 'tax'] as const;

/**
 * Every loan paid out in the period, with what it still owes and where it
 * stands: the pilot's "Provider loans" and "Borrower performance" in one
 * list (the same loans; the second only added days in arrears).
 */
export function LoansTab({ scope, url }: Readonly<{ scope: ReportScope; url: UrlState }>) {
  const t = useTranslations('lending.reports');
  const locale = useLocale();
  const paging = useReportPaging(url);
  const standing = url.get('standing');
  const filters = { q: url.get('q'), standing, sort: paging.sortParam };
  const report = useReportLoans({
    ...scope,
    ...filters,
    page: paging.page,
    pageSize: paging.pageSize,
  });
  type Row = NonNullable<typeof report.data>['rows'][number];
  const totals = report.data?.totals;
  const day = (iso: string | null) =>
    iso ? formatDate(`${iso}T00:00:00Z`, locale, { dateStyle: 'medium', timeZone: 'UTC' }) : '—';

  const columns: DataTableColumn<Row>[] = [
    {
      id: 'loan',
      header: t('cols.loan'),
      sortable: true,
      hideable: false,
      cell: (r) => (
        <Link
          href={`/admin/loans/${r.loanId}`}
          className="font-mono text-primary-text hover:underline"
        >
          {r.loanNumber}
        </Link>
      ),
      footer: totals ? t('totalLoans', { count: totals.loans }) : undefined,
    },
    {
      id: 'borrower',
      header: t('cols.borrower'),
      sortable: true,
      cell: (r) => (
        <Link href={`/admin/borrowers/${r.borrowerId}`} className="hover:underline">
          <BorrowerCell borrower={{ fullName: r.borrowerName, phoneNumber: r.borrowerPhone }} />
        </Link>
      ),
    },
    {
      id: 'provider',
      header: t('cols.product'),
      sortable: true,
      hideOnMobile: true,
      cell: (r) => (
        <span className="text-xs">
          {r.product}
          <span className="block text-muted-foreground">{r.provider}</span>
        </span>
      ),
    },
    {
      id: 'account',
      header: t('cols.account'),
      hideOnMobile: true,
      className: 'font-mono text-xs',
      cell: (r) => r.account,
    },
    {
      id: 'disbursed',
      header: t('cols.disbursed'),
      sortable: true,
      className: 'whitespace-nowrap',
      cell: (r) => day(r.disbursementDate),
    },
    {
      id: 'maturity',
      header: t('cols.maturity'),
      sortable: true,
      hideOnMobile: true,
      className: 'whitespace-nowrap',
      cell: (r) => day(r.maturityDate),
    },
    {
      id: 'principal',
      header: t('cols.principalAmount'),
      align: 'end',
      sortable: true,
      cell: (r) => <Money value={r.principalAmount} />,
      footer: totals ? <TotalMoney value={totals.principalAmount} /> : undefined,
    },
    {
      id: 'outstanding',
      header: t('cols.principalOutstanding'),
      align: 'end',
      sortable: true,
      cell: (r) => <Money value={r.principal} muted />,
      footer: totals ? <TotalMoney value={totals.principal} /> : undefined,
    },
    ...PARTS.map((key): DataTableColumn<Row> => ({
      id: key,
      header: t(`parts.${key}`),
      align: 'end',
      hideOnMobile: true,
      cell: (r) => <Money value={r[key]} muted />,
      footer: totals ? <TotalMoney value={totals[key]} /> : undefined,
    })),
    {
      id: 'total',
      header: t('cols.totalOutstanding'),
      align: 'end',
      cell: (r) => <Money value={r.totalOutstanding} strong />,
      footer: totals ? <TotalMoney value={totals.totalOutstanding} /> : undefined,
    },
    {
      id: 'dpd',
      header: t('cols.dpd'),
      align: 'end',
      sortable: true,
      cell: (r) => (
        <span className={r.daysPastDue > 0 ? 'font-semibold text-danger tabular' : 'tabular'}>
          {r.daysPastDue}
        </span>
      ),
    },
    {
      id: 'class',
      header: t('cols.class'),
      hideOnMobile: true,
      cell: (r) => (r.classification ? t(`classes.${r.classification}`) : '—'),
    },
    {
      id: 'standing',
      header: t('standing.label'),
      cell: (r) => <StandingBadge standing={r.standing} />,
    },
  ];

  return (
    <ReportTable
      tableId="lending-report-loans"
      caption={t('tabs.loans')}
      query={report}
      url={url}
      columns={columns}
      getRowId={(r) => r.loanId}
      emptyTitle={standing || filters.q ? t('loans.noneMatch') : t('loans.none')}
      filters={
        <FilterSelect
          label={t('standing.label')}
          value={standing}
          onChange={(next) => url.filter({ standing: next })}
          allLabel={t('standing.all')}
          options={STANDINGS.map((s) => ({ value: s, label: t(`standing.${s}`) }))}
        />
      }
      actions={<ReportExport report="loans" query={{ ...scope, ...filters }} />}
    />
  );
}
