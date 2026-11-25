'use client';

import { PlayCircle, Send } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { formatDateTime } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Alert } from '@/shared/ui/feedback';
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/menu';
import { PageHeader } from '@/shared/ui/page-header';
import { toast } from '@/shared/ui/toaster';
import {
  useDisbursementCounts,
  useDisbursements,
  useProcessDisbursementQueue,
  useResolveDisbursement,
} from '../../hooks/use-origination';
import { useUrlState } from '../../hooks/use-url-state';
import { lp } from '../../permissions';
import { ActionDialog } from '../shared/action-dialog';
import { BorrowerCell } from '../shared/borrower-cell';
import { LendingStatus, useStatusLabel } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';
import { Money } from '../shared/money';

type Attempt = ApiSchemas['LendingDisbursementRow'];

const TABS = ['UNKNOWN', 'PENDING', 'SENT', 'FAILED', 'SUCCEEDED', 'REVERSED'] as const;
const ALL = 'ALL';

/**
 * Money on its way to borrowers. An attempt core banking never answered is
 * "unknown": someone checks the transfer there and records what happened,
 * and a second person approves that before the books move.
 */
export function DisbursementsPage() {
  const t = useTranslations('lending.disbursements');
  const tf = useTranslations('lending.fields');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const locale = useLocale();
  const { can } = usePermissions();
  const url = useUrlState();
  const statusLabel = useStatusLabel();
  const status = url.get('status');
  const attempts = useDisbursements({ status, page: url.page, pageSize: url.pageSize });
  const counts = useDisbursementCounts();
  const processQueue = useProcessDisbursementQueue();
  const resolve = useResolveDisbursement();
  const [resolving, setResolving] = useState<Attempt | null>(null);
  const canUpdate = can(lp('disbursements', 'update'));

  const columns: DataTableColumn<Attempt>[] = [
    {
      id: 'requested',
      header: tf('requested'),
      cell: (a) => <span className="text-xs">{formatDateTime(a.createdAt, locale)}</span>,
    },
    {
      id: 'loan',
      header: tf('loan'),
      hideable: false,
      cell: (a) => (
        <div className="min-w-0">
          <Link
            href={`/admin/loans/${a.loan.id}`}
            className="font-mono font-semibold text-primary-text hover:underline"
          >
            {a.loan.loanNumber}
          </Link>
          <p className="truncate text-xs text-muted-foreground">{a.loan.providerName}</p>
        </div>
      ),
    },
    {
      id: 'borrower',
      header: tf('borrower'),
      cell: (a) => <BorrowerCell borrower={a.loan.borrower} />,
    },
    {
      id: 'debit',
      header: t('debitAccount'),
      hideOnMobile: true,
      cell: (a) => <span className="font-mono">{a.loan.fundingAccountNo ?? '—'}</span>,
    },
    {
      id: 'credit',
      header: t('creditAccount'),
      hideOnMobile: true,
      cell: (a) => <span className="font-mono">{a.creditAccount}</span>,
    },
    {
      id: 'amount',
      header: tf('amount'),
      align: 'end',
      cell: (a) => <Money value={a.amount} strong />,
    },
    {
      id: 'status',
      header: tf('status'),
      width: 170,
      cell: (a) => <LendingStatus status={a.status} />,
    },
    {
      id: 'detail',
      header: t('referenceOrDetail'),
      hideOnMobile: true,
      className: 'max-w-64 text-xs text-muted-foreground',
      cell: (a) => (
        <>
          {a.cbsReference ? <p className="font-mono text-foreground">{a.cbsReference}</p> : null}
          {a.errorMessage ?? (a.httpStatus && !a.cbsReference ? `HTTP ${a.httpStatus}` : '')}
        </>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        icon={<Send />}
        title={t('title')}
        description={t('description')}
        actions={
          canUpdate ? (
            <Button
              variant="outline"
              loading={processQueue.isPending}
              onClick={async () => {
                try {
                  const { data } = await processQueue.mutateAsync();
                  if ('attempted' in data) {
                    toast.success(
                      data.paused
                        ? t('queue.paused')
                        : t('queue.done', {
                            attempted: data.attempted,
                            unknown: data.markedUnknown,
                          }),
                    );
                  }
                } catch (error) {
                  toast.error(describeError(error, te).message);
                }
              }}
            >
              <PlayCircle aria-hidden />
              {t('queue.run')}
            </Button>
          ) : undefined
        }
      />

      {counts.data && !counts.data.disbursementsEnabled ? (
        <Alert tone="warning" title={t('pausedTitle')} className="mb-4">
          {t('pausedHelp')}
        </Alert>
      ) : null}

      <Tabs
        value={status || ALL}
        onValueChange={(next) => url.filter({ status: next === ALL ? null : next })}
      >
        <TabsList className="mb-4 overflow-x-auto">
          <TabsTrigger value={ALL}>{tc('all')}</TabsTrigger>
          {TABS.map((tab) => (
            <TabsTrigger key={tab} value={tab} className="flex items-center gap-1.5">
              {statusLabel(tab)}
              {counts.data?.counts[tab] ? (
                <span className="rounded-pill bg-muted px-1.5 text-[10px] leading-4 font-bold tabular text-muted-foreground">
                  {counts.data.counts[tab]}
                </span>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <LendingTable
        tableId="lending-disbursements"
        caption={t('title')}
        query={attempts}
        url={url}
        columns={columns}
        getRowId={(a) => a.id}
        emptyTitle={t('empty')}
        rowActions={(a) =>
          canUpdate && a.status === 'UNKNOWN' ? (
            <Button size="sm" variant="outline" onClick={() => setResolving(a)}>
              {t('resolve.action')}
            </Button>
          ) : null
        }
      />

      <ActionDialog
        open={!!resolving}
        onOpenChange={(open) => !open && setResolving(null)}
        title={t('resolve.title', { loan: resolving?.loan.loanNumber ?? '' })}
        description={t('resolve.help')}
        needsApproval
        successMessage={t('resolve.done')}
        fields={[
          {
            name: 'resolution',
            label: t('resolve.outcome'),
            kind: 'select',
            required: true,
            options: [
              { value: 'CONFIRM', label: t('resolve.confirm') },
              { value: 'FAIL', label: t('resolve.fail') },
            ],
          },
          {
            name: 'reference',
            label: t('resolve.reference'),
            help: t('resolve.referenceHelp'),
            maxLength: 60,
          },
          {
            name: 'note',
            label: t('resolve.note'),
            kind: 'textarea',
            required: true,
            minLength: 5,
          },
        ]}
        onSubmit={(v) =>
          resolve.mutateAsync({
            id: resolving!.id,
            resolution: v.resolution!,
            reference: v.reference,
            note: v.note!,
          })
        }
      />
    </>
  );
}
