'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { SubTable } from '@/shared/ui/data-table-detail';
import { useReportAging, useReportBorrowerAging } from '../../hooks/use-reports';
import type { UrlState } from '../../hooks/use-url-state';
import { percentOf } from '../../lib/format';
import { BorrowerCell } from '../shared/borrower-cell';
import { FilterSelect } from '../shared/filter-select';
import { LendingTable } from '../shared/lending-table';
import { Money } from '../shared/money';
import { Section } from '../shared/section';
import { NBE_CLASSES, NON_PERFORMING } from './nbe';
import { Loaded, ReportExport, type ReportScope } from './report-shared';

const PARTS = ['interest', 'fee', 'penalty', 'tax'] as const;

/**
 * The book today as the National Bank classes it, by days past due, and the
 * borrowers in arrears, each classed by their most overdue loan. A snapshot:
 * the period does not apply.
 */
export function AgingTab({ scope, url }: Readonly<{ scope: ReportScope; url: UrlState }>) {
  const t = useTranslations('lending.reports');
  const book = { providerId: scope.providerId, unit: scope.unit };
  const aging = useReportAging(book);
  const cls = url.get('class');
  const q = url.get('q');
  const borrowers = useReportBorrowerAging({
    ...book,
    class: cls,
    q,
    page: url.page,
    pageSize: url.pageSize,
  });
  type B = NonNullable<typeof borrowers.data>['items'][number];
  const borrowerColumns: DataTableColumn<B>[] = [
    {
      id: 'borrower',
      header: t('cols.borrower'),
      hideable: false,
      cell: (b) => (
        <Link href={`/admin/borrowers/${b.borrowerId}`} className="hover:underline">
          <BorrowerCell borrower={{ fullName: b.borrowerName, phoneNumber: b.phoneNumber }} />
        </Link>
      ),
    },
    {
      id: 'providers',
      header: t('cols.provider'),
      hideOnMobile: true,
      cell: (b) => b.providers.join(', '),
    },
    {
      id: 'loans',
      header: t('cols.loans'),
      cell: (b) => (
        <Link
          href={`/admin/loans/${b.worstLoanId}`}
          className="font-mono text-xs text-primary-text hover:underline"
        >
          {b.loanNumbers.join(' ')}
        </Link>
      ),
    },
    {
      id: 'dpd',
      header: t('cols.dpd'),
      align: 'end',
      cell: (b) => <span className="font-semibold text-danger tabular">{b.daysPastDue}</span>,
    },
    { id: 'class', header: t('cols.class'), cell: (b) => t(`classes.${b.classification}`) },
    {
      id: 'principal',
      header: t('parts.principal'),
      align: 'end',
      cell: (b) => <Money value={b.principal} />,
    },
    ...PARTS.map((key): DataTableColumn<B> => ({
      id: key,
      header: t(`parts.${key}`),
      align: 'end',
      hideOnMobile: true,
      cell: (b) => <Money value={b[key]} muted />,
    })),
    {
      id: 'overdue',
      header: t('cols.overdue'),
      align: 'end',
      hideOnMobile: true,
      cell: (b) => <Money value={b.overduePrincipal} />,
    },
    {
      id: 'outstanding',
      header: t('cols.outstanding'),
      align: 'end',
      cell: (b) => <Money value={b.totalOutstanding} strong />,
    },
  ];

  return (
    <div className="space-y-4">
      <Loaded query={aging}>
        {(a) => {
          const rows =
            a.classification.length > 1
              ? [...a.classification, { providerId: 'total', providerName: t('total'), ...a.total }]
              : a.classification;
          return (
            <>
              <Section
                title={t('aging.classification')}
                description={t('aging.classificationHelp')}
                actions={<ReportExport report="classification" query={book} />}
                flush
              >
                <SubTable
                  caption={t('aging.classification')}
                  data={rows}
                  getRowId={(r) => r.providerId}
                  columns={[
                    {
                      id: 'provider',
                      header: t('cols.provider'),
                      cell: (r) =>
                        r.providerId === 'total' ? (
                          <strong>{r.providerName}</strong>
                        ) : (
                          r.providerName
                        ),
                    },
                    ...NBE_CLASSES.map((key) => ({
                      id: key,
                      header: t(`classes.${key}`),
                      align: 'end' as const,
                      cell: (r: (typeof rows)[number]) => (
                        <span className="tabular">
                          {r.classes[key].loans} ·{' '}
                          <Money value={r.classes[key].outstanding} muted />
                        </span>
                      ),
                    })),
                    {
                      id: 'total',
                      header: t('cols.outstanding'),
                      align: 'end' as const,
                      cell: (r) => <Money value={r.total.outstanding} strong />,
                    },
                    {
                      id: 'npl',
                      header: t('aging.nplRatio'),
                      align: 'end' as const,
                      cell: (r) =>
                        percentOf(
                          NON_PERFORMING.reduce((sum, key) => sum + r.classes[key].principal, 0),
                          r.total.principal,
                          2,
                        ),
                    },
                  ]}
                />
              </Section>
              <Section
                title={t('aging.buckets')}
                actions={<ReportExport report="aging" query={book} />}
                flush
              >
                <SubTable
                  caption={t('aging.buckets')}
                  data={a.buckets}
                  getRowId={(b) => b.bucket}
                  columns={[
                    { id: 'bucket', header: t('cols.dpd'), cell: (b) => b.bucket },
                    { id: 'loans', header: t('cols.loans'), align: 'end', cell: (b) => b.loans },
                    {
                      id: 'principal',
                      header: t('parts.principal'),
                      align: 'end',
                      cell: (b) => <Money value={b.principal} />,
                    },
                    {
                      id: 'outstanding',
                      header: t('cols.outstanding'),
                      align: 'end',
                      cell: (b) => <Money value={b.totalOutstanding} />,
                    },
                  ]}
                />
              </Section>
            </>
          );
        }}
      </Loaded>
      <LendingTable
        tableId="lending-borrower-aging"
        caption={t('aging.borrowers')}
        query={borrowers}
        url={url}
        columns={borrowerColumns}
        getRowId={(b) => b.borrowerId}
        emptyTitle={cls ? t('aging.noneInClass') : t('aging.nonePastDue')}
        filters={
          <FilterSelect
            label={t('cols.class')}
            value={cls}
            onChange={(next) => url.filter({ class: next })}
            allLabel={t('aging.pastDue')}
            options={NBE_CLASSES.map((key) => ({ value: key, label: t(`classes.${key}`) }))}
          />
        }
        actions={<ReportExport report="borrower-aging" query={{ ...book, class: cls, q }} />}
      />
      <p className="text-xs text-muted-foreground">{t('aging.footnote')}</p>
    </div>
  );
}
