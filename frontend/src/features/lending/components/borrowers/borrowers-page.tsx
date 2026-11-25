'use client';

import { Users } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { ApiSchemas } from '@/shared/api';
import { Badge } from '@/shared/ui/badge';
import { Switch } from '@/shared/ui/choice';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Label } from '@/shared/ui/input';
import { PageHeader } from '@/shared/ui/page-header';
import { RelativeTime } from '@/shared/ui/relative-time';
import { useBorrowers } from '../../hooks/use-borrowers';
import { useUrlState } from '../../hooks/use-url-state';
import { displayPhone } from '../../lib/format';
import { FilterSelect } from '../shared/filter-select';
import { LendingStatus, useStatusLabel } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';

type Borrower = ApiSchemas['LendingBorrowerListItem'];

/** Everyone who has signed in to the borrower app, with their loans and arrears. */
export function BorrowersPage() {
  const t = useTranslations('lending.borrowers');
  const tf = useTranslations('lending.fields');
  const tc = useTranslations('common');
  const locale = useLocale();
  const router = useRouter();
  const url = useUrlState();
  const statusLabel = useStatusLabel();
  const borrowers = useBorrowers({
    q: url.get('q'),
    status: url.get('status'),
    npl: url.get('npl') === '1',
    page: url.page,
    pageSize: url.pageSize,
  });

  const columns: DataTableColumn<Borrower>[] = [
    {
      id: 'borrower',
      header: tf('borrower'),
      hideable: false,
      cell: (b) => (
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 truncate font-semibold">
            {b.fullName ?? '—'}
            {b.isNpl ? <Badge tone="danger">{t('npl')}</Badge> : null}
          </p>
          <p className="text-xs text-muted-foreground">{displayPhone(b.phoneNumber)}</p>
        </div>
      ),
    },
    {
      id: 'branch',
      header: t('branch.label'),
      hideOnMobile: true,
      cell: (b) => <span className="font-mono text-xs">{b.branchCode ?? '—'}</span>,
    },
    {
      id: 'loans',
      header: t('loans'),
      align: 'end',
      cell: (b) => (
        <span className="tabular">
          {b.activeLoans} / {b.loanCount}
        </span>
      ),
    },
    {
      id: 'dpd',
      header: t('worstArrears'),
      align: 'end',
      hideOnMobile: true,
      cell: (b) => (
        <span
          className={
            b.maxDaysPastDue > 0
              ? 'font-semibold text-danger tabular'
              : 'tabular text-muted-foreground'
          }
        >
          {b.maxDaysPastDue}
        </span>
      ),
    },
    {
      id: 'seen',
      header: t('lastSeen'),
      hideOnMobile: true,
      cell: (b) => (
        <RelativeTime value={b.lastSeenAt} locale={locale} className="text-muted-foreground" />
      ),
    },
    {
      id: 'status',
      header: tf('status'),
      width: 130,
      cell: (b) => <LendingStatus status={b.status} />,
    },
  ];

  return (
    <>
      <PageHeader icon={<Users />} title={t('title')} description={t('description')} />
      <LendingTable
        tableId="lending-borrowers"
        caption={t('title')}
        query={borrowers}
        url={url}
        columns={columns}
        getRowId={(b) => b.id}
        onRowClick={(b) => router.push(`/admin/borrowers/${b.id}`)}
        search={t('search')}
        emptyTitle={t('empty')}
        filters={
          <>
            <FilterSelect
              label={tf('status')}
              value={url.get('status')}
              onChange={(status) => url.filter({ status })}
              allLabel={tc('all')}
              options={['ACTIVE', 'BLOCKED'].map((s) => ({ value: s, label: statusLabel(s) }))}
            />
            <span className="flex items-center gap-2">
              <Switch
                id="borrowers-npl"
                checked={url.get('npl') === '1'}
                onCheckedChange={(on) => url.filter({ npl: on ? '1' : null })}
              />
              <Label htmlFor="borrowers-npl" className="text-xs">
                {t('nplOnly')}
              </Label>
            </span>
          </>
        }
      />
    </>
  );
}
