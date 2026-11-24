'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { formatDate } from '@/shared/lib/format';
import { SubTable } from '@/shared/ui/data-table-detail';
import { PageSkeleton } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { useAccountLedger } from '../../hooks/use-accounting';
import { useUrlState } from '../../hooks/use-url-state';
import { isoToday } from '../../lib/format';
import { DateRangeFilter, rangeOf } from '../shared/date-range-filter';
import { DownloadButton } from '../shared/download-button';
import { Money } from '../shared/money';
import { QueryError } from '../shared/query-error';
import { FigureTiles, Section } from '../shared/section';

/** One ledger account over a period: opening balance, every line, closing balance. */
export function AccountLedgerPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.accounting');
  const locale = useLocale();
  const url = useUrlState();
  const defaults = { from: isoToday(-30), to: isoToday() };
  const range = rangeOf(url, defaults);
  const ledger = useAccountLedger(id, range);

  if (ledger.isPending) return <PageSkeleton />;
  if (ledger.error || !ledger.data)
    return <QueryError error={ledger.error} onRetry={() => ledger.refetch()} />;
  const { account, openingBalance, closingBalance, rows } = ledger.data;

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <Link
              href="/admin/accounting"
              aria-label={t('back')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
            <span className="font-mono">{account.code}</span> {account.name}
          </span>
        }
        description={`${account.provider} · ${t(`accountTypes.${account.type}`)}`}
        actions={
          <DownloadButton
            path={`/accounting/accounts/${id}/ledger/export`}
            query={range}
            fallbackName={`ledger-${account.code}.csv`}
          >
            {t('export')}
          </DownloadButton>
        }
      />
      <div className="space-y-4">
        <FigureTiles
          items={[
            { label: t('opening'), value: <Money value={openingBalance} /> },
            { label: t('closing'), value: <Money value={closingBalance} />, strong: true },
          ]}
        />
        <Section
          title={t('lines')}
          actions={<DateRangeFilter url={url} defaults={defaults} />}
          flush
        >
          <SubTable
            caption={t('lines')}
            data={rows}
            getRowId={(r, i) => `${r.journalNo}-${i}`}
            emptyText={t('noLines')}
            columns={[
              { id: 'date', header: t('date'), cell: (r) => formatDate(r.date, locale) },
              {
                id: 'journal',
                header: t('journal'),
                cell: (r) => <span className="font-mono text-xs">{r.journalNo}</span>,
              },
              {
                id: 'description',
                header: t('description'),
                className: 'max-w-96',
                cell: (r) => r.description,
              },
              {
                id: 'debit',
                header: t('debit'),
                align: 'end',
                cell: (r) => (r.debit ? <Money value={r.debit} /> : ''),
              },
              {
                id: 'credit',
                header: t('credit'),
                align: 'end',
                cell: (r) => (r.credit ? <Money value={r.credit} /> : ''),
              },
              {
                id: 'balance',
                header: t('balance'),
                align: 'end',
                cell: (r) => <Money value={r.balance} strong />,
              },
            ]}
          />
        </Section>
      </div>
    </>
  );
}
