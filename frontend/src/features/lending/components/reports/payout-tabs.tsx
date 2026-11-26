'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { useMoney } from '../../hooks/use-money';
import { useReportDisbursements, useReportRepayments } from '../../hooks/use-reports';
import type { UrlState } from '../../hooks/use-url-state';
import { BorrowerCell } from '../shared/borrower-cell';
import { FilterSelect } from '../shared/filter-select';
import { LendingStatus } from '../shared/lending-status';
import { Money } from '../shared/money';
import {
  OutcomeBadge,
  ReportExport,
  ReportTable,
  TotalMoney,
  useReportPaging,
  type ReportScope,
} from './report-shared';

const OUTCOMES = ['PAID_OUT', 'FAILED', 'AWAITING', 'RETURNED'] as const;
const CHANNELS = ['SUPERAPP', 'MANUAL'] as const;
const RECEIPT_STATUSES = ['POSTED', 'REVERSED'] as const;
const PORTIONS = ['principal', 'interest', 'fee', 'penalty', 'tax', 'excess'] as const;

function useDay() {
  const locale = useLocale();
  return (iso: string | null) =>
    iso ? formatDate(`${iso}T00:00:00Z`, locale, { dateStyle: 'medium', timeZone: 'UTC' }) : '—';
}

function LoanLink({ id, number }: Readonly<{ id: string; number: string }>) {
  return (
    <Link href={`/admin/loans/${id}`} className="font-mono text-primary-text hover:underline">
      {number}
    </Link>
  );
}

/**
 * Each loan's payout: paid out in the period, or asked for in it and not
 * paid. One row a loan however many attempts it took, so the totals say how
 * much reached borrowers and how much did not.
 */
export function DisbursementsTab({ scope, url }: Readonly<{ scope: ReportScope; url: UrlState }>) {
  const t = useTranslations('lending.reports');
  const locale = useLocale();
  const day = useDay();
  const paging = useReportPaging(url);
  const outcome = url.get('outcome');
  const filters = { q: url.get('q'), outcome, sort: paging.sortParam };
  const report = useReportDisbursements({
    ...scope,
    ...filters,
    page: paging.page,
    pageSize: paging.pageSize,
  });
  type Row = NonNullable<typeof report.data>['rows'][number];
  const totals = report.data?.totals;

  const columns: DataTableColumn<Row>[] = [
    {
      id: 'date',
      header: t('cols.date'),
      sortable: true,
      className: 'whitespace-nowrap',
      cell: (r) => (
        <span>
          {day(r.disbursementDate)}
          {r.requestedAt ? (
            <span className="block text-xs text-muted-foreground">
              {t('disbursements.requested', { at: formatDateTime(r.requestedAt, locale) })}
            </span>
          ) : null}
        </span>
      ),
      footer: totals ? t('totalLoans', { count: totals.loans }) : undefined,
    },
    {
      id: 'loan',
      header: t('cols.loan'),
      sortable: true,
      hideable: false,
      cell: (r) => <LoanLink id={r.loanId} number={r.loanNumber} />,
    },
    {
      id: 'borrower',
      header: t('cols.borrower'),
      cell: (r) => (
        <BorrowerCell borrower={{ fullName: r.borrowerName, phoneNumber: r.borrowerPhone }} />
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
      id: 'debit',
      header: t('disbursements.debit'),
      hideOnMobile: true,
      className: 'font-mono text-xs',
      cell: (r) => r.debitAccount ?? '—',
    },
    {
      id: 'credit',
      header: t('disbursements.credit'),
      className: 'font-mono text-xs',
      cell: (r) => r.creditAccount,
    },
    {
      id: 'principal',
      header: t('cols.principalAmount'),
      align: 'end',
      sortable: true,
      cell: (r) => <Money value={r.principal} />,
      footer: totals ? <TotalMoney value={totals.principal} /> : undefined,
    },
    {
      id: 'credited',
      header: t('disbursements.credited'),
      align: 'end',
      cell: (r) => <Money value={r.credited} muted />,
      footer: totals ? <TotalMoney value={totals.credited} /> : undefined,
    },
    {
      id: 'difference',
      header: t('disbursements.difference'),
      menuLabel: t('disbursements.difference'),
      align: 'end',
      cell: (r) => (
        <Money
          value={r.principal - r.credited}
          muted
          className={r.principal !== r.credited ? 'font-semibold text-danger' : undefined}
        />
      ),
      footer: totals ? <TotalMoney value={totals.principal - totals.credited} /> : undefined,
    },
    {
      id: 'outcome',
      header: t('outcome.label'),
      cell: (r) => <OutcomeBadge outcome={r.outcome} />,
    },
    {
      id: 'attempt',
      header: t('disbursements.lastAttempt'),
      hideOnMobile: true,
      cell: (r) =>
        r.status ? (
          <span className="flex flex-col items-start gap-0.5">
            <LendingStatus status={r.status} />
            {r.attempts > 1 ? (
              <span className="text-xs text-muted-foreground">
                {t('disbursements.attempts', { count: r.attempts })}
              </span>
            ) : null}
          </span>
        ) : (
          '—'
        ),
    },
    {
      id: 'detail',
      header: t('cols.detail'),
      hideOnMobile: true,
      className: 'max-w-64 text-xs text-muted-foreground',
      cell: (r) => r.cbsReference ?? r.error ?? (r.httpStatus ? `HTTP ${r.httpStatus}` : '—'),
    },
  ];

  return (
    <div className="space-y-2">
      <ReportTable
        tableId="lending-report-disbursements"
        caption={t('tabs.disbursements')}
        query={report}
        url={url}
        columns={columns}
        getRowId={(r) => r.loanId}
        emptyTitle={t('disbursements.none')}
        filters={
          <FilterSelect
            label={t('outcome.label')}
            value={outcome}
            onChange={(next) => url.filter({ outcome: next })}
            allLabel={t('outcome.all')}
            options={OUTCOMES.map((o) => ({ value: o, label: t(`outcome.${o}`) }))}
          />
        }
        actions={<ReportExport report="disbursements" query={{ ...scope, ...filters }} />}
      />
      <p className="text-xs text-muted-foreground">{t('disbursements.help')}</p>
    </div>
  );
}

/** Every receipt with a value date in the period, split as it was applied. */
export function RepaymentsTab({ scope, url }: Readonly<{ scope: ReportScope; url: UrlState }>) {
  const t = useTranslations('lending.reports');
  const tf = useTranslations('lending.fields');
  const locale = useLocale();
  const money = useMoney();
  const day = useDay();
  const paging = useReportPaging(url);
  const filters = {
    q: url.get('q'),
    channel: url.get('channel'),
    status: url.get('status'),
    sort: paging.sortParam,
  };
  const report = useReportRepayments({
    ...scope,
    ...filters,
    page: paging.page,
    pageSize: paging.pageSize,
  });
  type Row = NonNullable<typeof report.data>['rows'][number];
  const totals = report.data?.totals;
  const channel = (c: string) =>
    t.has(`repayments.channels.${c}`) ? t(`repayments.channels.${c}`) : c;

  const columns: DataTableColumn<Row>[] = [
    {
      id: 'date',
      header: tf('valueDate'),
      sortable: true,
      className: 'whitespace-nowrap',
      cell: (r) => (
        <span>
          {day(r.valueDate)}
          <span className="block text-xs text-muted-foreground">
            {formatDateTime(r.receivedAt, locale)}
          </span>
        </span>
      ),
      footer: totals ? t('totalReceipts', { count: totals.receipts }) : undefined,
    },
    {
      id: 'receipt',
      header: tf('receipt'),
      sortable: true,
      className: 'font-mono text-xs',
      cell: (r) => r.receiptNo,
    },
    {
      id: 'loan',
      header: t('cols.loan'),
      sortable: true,
      hideable: false,
      cell: (r) => <LoanLink id={r.loanId} number={r.loanNumber} />,
    },
    {
      id: 'borrower',
      header: t('cols.borrower'),
      cell: (r) => (
        <BorrowerCell borrower={{ fullName: r.borrowerName, phoneNumber: r.borrowerPhone }} />
      ),
    },
    {
      id: 'product',
      header: t('cols.product'),
      hideOnMobile: true,
      cell: (r) => (
        <span className="text-xs">
          {r.product}
          <span className="block text-muted-foreground">{r.provider}</span>
        </span>
      ),
    },
    {
      id: 'channel',
      header: tf('channel'),
      cell: (r) => (
        <span className="text-xs">
          {channel(r.channel)}
          {r.source ? (
            <span className="block text-muted-foreground">{channel(r.source)}</span>
          ) : null}
        </span>
      ),
    },
    {
      id: 'reference',
      header: tf('reference'),
      hideOnMobile: true,
      className: 'font-mono text-xs',
      cell: (r) => r.externalReference ?? '—',
    },
    {
      id: 'into',
      header: t('repayments.collectedInto'),
      hideOnMobile: true,
      className: 'font-mono text-xs',
      cell: (r) => r.collectionAccount ?? '—',
    },
    {
      id: 'amount',
      header: t('cols.amount'),
      align: 'end',
      sortable: true,
      cell: (r) => <Money value={r.amount} strong />,
      footer: totals ? <TotalMoney value={totals.amount} /> : undefined,
    },
    ...PORTIONS.map((key): DataTableColumn<Row> => ({
      id: key,
      header: t(`parts.${key}`),
      align: 'end',
      hideOnMobile: key !== 'principal',
      cell: (r) => <Money value={r[key]} muted />,
      footer: totals ? <TotalMoney value={totals[key]} /> : undefined,
    })),
    {
      id: 'status',
      header: t('repayments.receipt'),
      cell: (r) => <LendingStatus status={r.status} />,
    },
  ];

  return (
    <div className="space-y-2">
      <ReportTable
        tableId="lending-report-repayments"
        caption={t('tabs.repayments')}
        query={report}
        url={url}
        columns={columns}
        getRowId={(r) => r.id}
        emptyTitle={t('repayments.none')}
        filters={
          <>
            <FilterSelect
              label={tf('channel')}
              value={filters.channel}
              onChange={(next) => url.filter({ channel: next })}
              allLabel={t('repayments.allChannels')}
              options={CHANNELS.map((c) => ({ value: c, label: channel(c) }))}
            />
            <FilterSelect
              label={t('repayments.receipt')}
              value={filters.status}
              onChange={(next) => url.filter({ status: next })}
              allLabel={t('repayments.allStatuses')}
              options={RECEIPT_STATUSES.map((s) => ({
                value: s,
                label: t(`repayments.statuses.${s}`),
              }))}
            />
          </>
        }
        actions={<ReportExport report="repayments" query={{ ...scope, ...filters }} />}
      />
      <p className="text-xs text-muted-foreground">
        {t('repayments.help')}
        {totals && totals.reversed.receipts > 0
          ? ` ${t('repayments.reversedNote', { count: totals.reversed.receipts, amount: money(totals.reversed.amount) })}`
          : ''}
      </p>
    </div>
  );
}
