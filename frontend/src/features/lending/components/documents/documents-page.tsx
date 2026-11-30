'use client';

import { FileCheck2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type { ApiSchemas } from '@/shared/api';
import { Badge } from '@/shared/ui/badge';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/menu';
import { PageHeader } from '@/shared/ui/page-header';
import { RelativeTime } from '@/shared/ui/relative-time';
import { useBorrowerDocuments } from '../../hooks/use-borrowers';
import { useMoney } from '../../hooks/use-money';
import { useMyScope } from '../../hooks/use-my-scope';
import { useUrlState } from '../../hooks/use-url-state';
import { FilterSelect } from '../shared/filter-select';
import { BorrowerCell } from '../shared/borrower-cell';
import { LendingStatus, useStatusLabel } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';

type Document = ApiSchemas['LendingBorrowerDocument'];

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED', 'WITHDRAWN', 'ALL'] as const;
const OWNERS = ['bank', 'providers', 'all'] as const;
const ONLY = ['overdue', 'loanWaiting'] as const;

/**
 * The document review queue. Bank staff decide the bank's documents, a
 * provider's staff their own provider's; everyone may look at the rest.
 * Documents past the review-time target are flagged, and so are borrowers
 * whose application waits for them; either can be shown alone.
 */
export function DocumentsPage() {
  const t = useTranslations('lending.documents');
  const tf = useTranslations('lending.fields');
  const locale = useLocale();
  const router = useRouter();
  const url = useUrlState();
  const statusLabel = useStatusLabel();
  const scoped = !!useMyScope().data?.providerId;
  const status = url.get('status') || 'PENDING';
  const owner = url.get('owner') || (scoped ? 'providers' : 'bank');
  const only = url.get('only');
  const money = useMoney();
  const documents = useBorrowerDocuments({
    status,
    owner,
    only,
    q: url.get('q'),
    page: url.page,
    pageSize: url.pageSize,
  });

  const columns: DataTableColumn<Document>[] = [
    {
      id: 'borrower',
      header: tf('borrower'),
      hideable: false,
      cell: (d) => (
        <div className="min-w-0">
          <BorrowerCell borrower={d.borrower} />
          {d.loanWaiting ? (
            <Badge tone="warning" className="mt-1">
              {t('loanWaiting', {
                amount: money(d.loanWaiting.amount),
                product: d.loanWaiting.productName,
              })}
            </Badge>
          ) : null}
        </div>
      ),
    },
    {
      id: 'document',
      header: t('document'),
      cell: (d) => (
        <div className="min-w-0">
          <p className="truncate font-medium">
            {d.typeName} <span className="text-xs text-muted-foreground">v{d.version}</span>
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {d.value ?? d.fileName ?? '—'}
            {d.replacesApproved ? ` · ${t('replacement')}` : ''}
          </p>
        </div>
      ),
    },
    {
      id: 'owner',
      header: t('owner'),
      hideOnMobile: true,
      cell: (d) => d.providerName ?? t('bank'),
    },
    {
      id: 'submitted',
      header: t('submitted'),
      hideOnMobile: true,
      cell: (d) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <RelativeTime value={d.submittedAt} locale={locale} className="text-muted-foreground" />
          {d.overdue ? <Badge tone="danger">{t('overdue')}</Badge> : null}
        </span>
      ),
    },
    {
      id: 'status',
      header: tf('status'),
      width: 130,
      cell: (d) => <LendingStatus status={d.status} />,
    },
  ];

  return (
    <>
      <PageHeader icon={<FileCheck2 />} title={t('title')} description={t('description')} />
      <Tabs
        value={status}
        onValueChange={(next) => url.filter({ status: next === 'PENDING' ? null : next })}
      >
        <TabsList className="mb-4 overflow-x-auto">
          {STATUSES.map((s) => (
            <TabsTrigger key={s} value={s}>
              {s === 'ALL' ? t('allStatuses') : statusLabel(s)}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <LendingTable
        tableId="lending-documents"
        caption={t('title')}
        query={documents}
        url={url}
        columns={columns}
        getRowId={(d) => d.id}
        onRowClick={(d) => router.push(`/admin/documents/${d.id}`)}
        search={t('search')}
        emptyTitle={
          only === 'overdue'
            ? t('emptyOverdue')
            : status === 'PENDING'
              ? t('emptyPending')
              : t('empty')
        }
        filters={
          <>
            {scoped ? null : (
              <FilterSelect
                label={t('owner')}
                value={owner}
                onChange={(next) => url.filter({ owner: next === 'bank' ? null : next })}
                options={OWNERS.map((o) => ({ value: o, label: t(`owners.${o}`) }))}
              />
            )}
            <FilterSelect
              label={t('only')}
              value={only}
              onChange={(next) => url.filter({ only: next || null })}
              allLabel={t('onlyAll')}
              options={ONLY.map((o) => ({ value: o, label: t(`onlyOptions.${o}`) }))}
            />
          </>
        }
      />
    </>
  );
}
