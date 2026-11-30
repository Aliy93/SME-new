'use client';

import { ClipboardList } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { ApiSchemas } from '@/shared/api';
import { formatDateTime } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { PageHeader } from '@/shared/ui/page-header';
import { useApplications } from '../../hooks/use-origination';
import { useUrlState } from '../../hooks/use-url-state';
import { BorrowerCell } from '../shared/borrower-cell';
import { FilterSelect } from '../shared/filter-select';
import { LendingStatus, useStatusLabel } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';
import { Money } from '../shared/money';

type Application = ApiSchemas['LendingApplicationListItem'];

const STATUSES = [
  'SUBMITTED',
  'AWAITING_DOCUMENTS',
  'APPROVED',
  'DISBURSED',
  'REJECTED',
  'CANCELLED',
  'LAPSED',
  'FAILED',
] as const;

/** Loan applications; those waiting for a loan officer, or for documents, come oldest first. */
export function ApplicationsPage() {
  const t = useTranslations('lending.applications');
  const tf = useTranslations('lending.fields');
  const tc = useTranslations('common');
  const locale = useLocale();
  const router = useRouter();
  const url = useUrlState();
  const statusLabel = useStatusLabel();
  const applications = useApplications({
    status: url.get('status'),
    q: url.get('q'),
    borrowerId: url.get('borrowerId'),
    page: url.page,
    pageSize: url.pageSize,
  });

  const columns: DataTableColumn<Application>[] = [
    {
      id: 'application',
      header: tf('application'),
      hideable: false,
      cell: (a) => (
        <div className="min-w-0">
          <p className="font-mono font-semibold">{a.applicationNo}</p>
          <p className="text-xs text-muted-foreground">{formatDateTime(a.createdAt, locale)}</p>
        </div>
      ),
    },
    {
      id: 'borrower',
      header: tf('borrower'),
      cell: (a) => (
        <span className="flex items-center gap-2">
          <BorrowerCell borrower={a.borrower} />
          {a.borrower.isNpl ? <Badge tone="danger">{t('npl')}</Badge> : null}
        </span>
      ),
    },
    {
      id: 'product',
      header: tf('product'),
      hideOnMobile: true,
      cell: (a) => (
        <div className="min-w-0">
          <p className="truncate">{a.product.name}</p>
          <p className="truncate text-xs text-muted-foreground">{a.providerName}</p>
        </div>
      ),
    },
    {
      id: 'requested',
      header: t('requested'),
      align: 'end',
      cell: (a) => <Money value={a.requestedAmount} />,
    },
    {
      id: 'approved',
      header: t('approved'),
      align: 'end',
      hideOnMobile: true,
      cell: (a) => <Money value={a.approvedAmount} />,
    },
    {
      id: 'score',
      header: tf('score'),
      align: 'end',
      width: 80,
      hideOnMobile: true,
      cell: (a) => <span className="tabular">{a.score ?? '—'}</span>,
    },
    {
      id: 'status',
      header: tf('status'),
      width: 180,
      cell: (a) => <LendingStatus status={a.status} />,
    },
  ];

  return (
    <>
      <PageHeader icon={<ClipboardList />} title={t('title')} description={t('description')} />
      <LendingTable
        tableId="lending-applications"
        caption={t('title')}
        query={applications}
        url={url}
        columns={columns}
        getRowId={(a) => a.id}
        onRowClick={(a) => router.push(`/admin/applications/${a.id}`)}
        search={t('search')}
        emptyTitle={t('empty')}
        filters={
          <FilterSelect
            label={tf('status')}
            value={url.get('status')}
            onChange={(status) => url.filter({ status })}
            allLabel={tc('all')}
            options={STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
          />
        }
      />
    </>
  );
}
