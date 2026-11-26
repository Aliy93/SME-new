'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { formatDate } from '@/shared/lib/format';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { useReportRegulatory } from '../../hooks/use-reports';
import type { UrlState } from '../../hooks/use-url-state';
import { Money } from '../shared/money';
import { ReportExport, ReportTable, type ReportScope } from './report-shared';

/**
 * The National Bank's loan return: every loan disbursed in the period. The
 * export is the regulator's template, column for column, ready to submit; the
 * screen shows what is needed to check it.
 */
export function RegisterTab({ scope, url }: Readonly<{ scope: ReportScope; url: UrlState }>) {
  const t = useTranslations('lending.reports');
  const locale = useLocale();
  const q = url.get('q');
  const register = useReportRegulatory({ ...scope, q, page: url.page, pageSize: url.pageSize });
  type Row = NonNullable<typeof register.data>['rows'][number];
  const documentTypes = register.data?.documentTypes ?? [];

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
      cell: (x) => (
        <span className="text-xs">
          {x.product}
          <span className="block text-muted-foreground">
            {t(`regulatory.facilities.${x.facility}`)}
          </span>
        </span>
      ),
    },
    {
      id: 'approved',
      header: t('regulatory.approved'),
      align: 'end',
      cell: (x) => <Money value={x.approvedAmount} />,
    },
    {
      id: 'disbursed',
      header: t('cols.disbursed'),
      hideOnMobile: true,
      className: 'whitespace-nowrap',
      cell: (x) =>
        formatDate(`${x.disbursementDate}T00:00:00Z`, locale, {
          dateStyle: 'medium',
          timeZone: 'UTC',
        }),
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
      cell: (x) => [x.region, x.city].filter(Boolean).join(', ') || '—',
    },
    ...documentTypes.map((d): DataTableColumn<Row> => ({
      id: `doc-${d.id}`,
      header: d.name,
      menuLabel: d.name,
      hideOnMobile: true,
      cell: (x) => x.documents[d.id] ?? '—',
    })),
  ];

  return (
    <div className="space-y-2">
      <ReportTable
        tableId="lending-register"
        caption={t('tabs.regulatory')}
        query={register}
        url={url}
        columns={columns}
        getRowId={(x) => x.loanId}
        emptyTitle={t('loans.none')}
        actions={
          <ReportExport
            report="regulatory"
            query={{ ...scope, q }}
            label={t('exports.regulatory')}
          />
        }
      />
      <p className="text-xs text-muted-foreground">{t('regulatory.help')}</p>
    </div>
  );
}
