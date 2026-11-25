'use client';

import { HandCoins } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { formatDateTime } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { minorToInput, useMoney } from '../../hooks/use-money';
import { useRequestSettlement, useUnbookedPayments } from '../../hooks/use-servicing';
import { useUrlState } from '../../hooks/use-url-state';
import { lp } from '../../permissions';
import { ActionDialog } from '../shared/action-dialog';
import { BorrowerCell } from '../shared/borrower-cell';
import { FilterSelect } from '../shared/filter-select';
import { LendingStatus, useStatusLabel } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';
import { Money } from '../shared/money';

type Payment = ApiSchemas['LendingUnbookedPayment'];

const STATUSES = ['PENDING', 'EXPIRED', 'FAILED'] as const;

/**
 * Wallet payments whose money is not on their loan: never confirmed, refused,
 * or confirmed with another amount. Staff settle one from the bank's FT
 * reference; the request is tied to the payment, so it is booked once.
 */
export function UnbookedPayments() {
  const t = useTranslations('lending.repayments.unbooked');
  const tf = useTranslations('lending.fields');
  const tc = useTranslations('common');
  const locale = useLocale();
  const money = useMoney();
  const { can } = usePermissions();
  const url = useUrlState();
  const statusLabel = useStatusLabel();
  const payments = useUnbookedPayments({
    status: url.get('status'),
    q: url.get('q'),
    page: url.page,
    pageSize: url.pageSize,
  });
  const settle = useRequestSettlement();
  const [settling, setSettling] = useState<Payment | null>(null);
  const maySettle = can(lp('repayments', 'create'));

  const columns: DataTableColumn<Payment>[] = [
    {
      id: 'started',
      header: t('started'),
      hideable: false,
      cell: (p) => <span className="text-xs">{formatDateTime(p.startedAt, locale)}</span>,
    },
    {
      id: 'loan',
      header: tf('loan'),
      cell: (p) => (
        <div className="min-w-0">
          <Link
            href={`/admin/loans/${p.loan.id}`}
            className="font-mono text-primary-text hover:underline"
          >
            {p.loan.loanNumber}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{p.loan.providerName}</p>
        </div>
      ),
    },
    {
      id: 'borrower',
      header: tf('borrower'),
      hideOnMobile: true,
      cell: (p) => <BorrowerCell borrower={p.loan.borrower} />,
    },
    {
      id: 'amount',
      header: t('asked'),
      align: 'end',
      cell: (p) => (
        <div>
          <Money value={p.amount} strong />
          {p.reportedAmount === null ? null : (
            <p className="text-xs text-warning">
              {t('reported', { amount: money(p.reportedAmount) })}
            </p>
          )}
        </div>
      ),
    },
    {
      id: 'why',
      header: t('why'),
      hideOnMobile: true,
      className: 'max-w-72 text-xs text-muted-foreground',
      cell: (p) => (
        <>
          <p>{p.failureReason ?? t('noConfirmation')}</p>
          <p className="truncate font-mono">{p.gatewayReference ?? p.transactionId}</p>
        </>
      ),
    },
    {
      id: 'status',
      header: tf('status'),
      width: 120,
      cell: (p) => <LendingStatus status={p.status} />,
    },
    {
      id: 'actions',
      header: '',
      align: 'end',
      hideable: false,
      cell: (p) =>
        maySettle ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setSettling(p)}>
            <HandCoins aria-hidden />
            {t('settle')}
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('help')}</p>
      <LendingTable
        tableId="lending-unbooked-payments"
        caption={t('title')}
        query={payments}
        url={url}
        columns={columns}
        getRowId={(p) => p.id}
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
      {settling ? (
        <ActionDialog
          key={settling.id}
          open
          onOpenChange={(open) => (open ? undefined : setSettling(null))}
          title={t('settleTitle', { loan: settling.loan.loanNumber })}
          description={t('settleHelp')}
          needsApproval
          successMessage={t('done')}
          fields={[
            {
              name: 'amount',
              label: tf('amount'),
              kind: 'amount',
              required: true,
              defaultValue: minorToInput(settling.reportedAmount ?? settling.amount),
            },
            {
              name: 'reference',
              label: t('reference'),
              required: true,
              minLength: 12,
              maxLength: 20,
              placeholder: 'FT26330ABCDE',
              defaultValue: settling.gatewayReference ?? '',
            },
            {
              name: 'paidOn',
              label: t('paidOn'),
              kind: 'date',
              required: true,
              defaultValue: settling.startedOn,
            },
            { name: 'note', label: tf('note'), kind: 'textarea', maxLength: 500 },
          ]}
          onSubmit={(v) =>
            settle.mutateAsync({
              id: settling.id,
              amount: v.amount!,
              reference: v.reference!.replace(/\s+/g, ''),
              paidOn: v.paidOn!,
              note: v.note || undefined,
            })
          }
          onDone={() => setSettling(null)}
        />
      ) : null}
    </>
  );
}
