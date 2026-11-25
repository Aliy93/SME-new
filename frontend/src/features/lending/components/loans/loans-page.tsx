'use client';

import { BadgeDollarSign } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { ApiSchemas } from '@/shared/api';
import { formatDate } from '@/shared/lib/format';
import { Switch } from '@/shared/ui/choice';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Label } from '@/shared/ui/input';
import { PageHeader } from '@/shared/ui/page-header';
import { useLoans } from '../../hooks/use-servicing';
import { useUrlState } from '../../hooks/use-url-state';
import { displayPhone } from '../../lib/format';
import { FilterSelect } from '../shared/filter-select';
import { LendingStatus, useStatusLabel } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';
import { Money } from '../shared/money';

type Loan = ApiSchemas['LendingLoanListItem'];

export const LOAN_STATUSES = [
  'PENDING_DISBURSEMENT',
  'ACTIVE',
  'PAID_OFF',
  'WRITTEN_OFF',
  'DISBURSEMENT_FAILED',
  'REVERSED',
] as const;

/** Every loan the member may see: filter by status and arrears, search by number, borrower or account. */
export function LoansPage() {
  const t = useTranslations('lending.loans');
  const tf = useTranslations('lending.fields');
  const tc = useTranslations('common');
  const locale = useLocale();
  const router = useRouter();
  const url = useUrlState();
  const statusLabel = useStatusLabel();
  const loans = useLoans({
    status: url.get('status'),
    overdue: url.get('overdue') === '1',
    borrowerId: url.get('borrowerId'),
    q: url.get('q'),
    page: url.page,
    pageSize: url.pageSize,
  });

  const columns: DataTableColumn<Loan>[] = [
    {
      id: 'loan',
      header: tf('loan'),
      hideable: false,
      cell: (l) => (
        <div className="min-w-0">
          <p className="font-mono font-semibold">{l.loanNumber}</p>
          <p className="truncate text-xs text-muted-foreground">{l.productName}</p>
        </div>
      ),
    },
    {
      id: 'borrower',
      header: tf('borrower'),
      cell: (l) => (
        <div className="min-w-0">
          <p className="truncate">{l.borrower.fullName ?? '—'}</p>
          <p className="text-xs text-muted-foreground">{displayPhone(l.borrower.phoneNumber)}</p>
        </div>
      ),
    },
    { id: 'provider', header: tf('provider'), hideOnMobile: true, cell: (l) => l.providerName },
    {
      id: 'branch',
      header: tf('branch'),
      hideOnMobile: true,
      cell: (l) => <span className="font-mono text-xs">{l.borrower.branchCode ?? '—'}</span>,
    },
    {
      id: 'principal',
      header: tf('principal'),
      align: 'end',
      hideOnMobile: true,
      cell: (l) => <Money value={l.principal} />,
    },
    {
      id: 'outstanding',
      header: tf('outstanding'),
      align: 'end',
      cell: (l) => <Money value={l.outstanding} strong muted />,
    },
    {
      id: 'dpd',
      header: tf('daysPastDue'),
      align: 'end',
      width: 110,
      cell: (l) => (
        <span
          className={
            l.daysPastDue > 0
              ? 'font-semibold text-danger tabular'
              : 'text-muted-foreground tabular'
          }
        >
          {l.daysPastDue}
        </span>
      ),
    },
    {
      id: 'maturity',
      header: tf('maturity'),
      hideOnMobile: true,
      cell: (l) => formatDate(l.maturityDate, locale),
    },
    {
      id: 'status',
      header: tf('status'),
      width: 170,
      cell: (l) => <LendingStatus status={l.status} />,
    },
  ];

  return (
    <>
      <PageHeader icon={<BadgeDollarSign />} title={t('title')} description={t('description')} />
      <LendingTable
        tableId="lending-loans"
        caption={t('title')}
        query={loans}
        url={url}
        columns={columns}
        getRowId={(l) => l.id}
        onRowClick={(l) => router.push(`/admin/loans/${l.id}`)}
        search={t('search')}
        emptyTitle={t('empty')}
        filters={
          <>
            <FilterSelect
              label={tf('status')}
              value={url.get('status')}
              onChange={(status) => url.filter({ status })}
              allLabel={tc('all')}
              options={LOAN_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
            />
            <span className="flex items-center gap-2">
              <Switch
                id="loans-overdue"
                checked={url.get('overdue') === '1'}
                onCheckedChange={(on) => url.filter({ overdue: on ? '1' : null })}
              />
              <Label htmlFor="loans-overdue" className="text-xs">
                {t('overdueOnly')}
              </Label>
            </span>
          </>
        }
      />
    </>
  );
}
