'use client';

import { ArrowRightLeft, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { formatDate } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Skeleton } from '@/shared/ui/feedback';
import {
  useCollectionPositions,
  useCollectionTransfers,
  useRequestCollectionTransfer,
  useReverseCollectionTransfer,
} from '../../hooks/use-accounting';
import { minorToInput, useMoney } from '../../hooks/use-money';
import type { UrlState } from '../../hooks/use-url-state';
import { isoToday } from '../../lib/format';
import { lp } from '../../permissions';
import { ActionDialog } from '../shared/action-dialog';
import { DateRangeFilter, rangeOf } from '../shared/date-range-filter';
import { ExportMenu } from '../shared/export-menu';
import { FilterSelect } from '../shared/filter-select';
import { LendingTable } from '../shared/lending-table';
import { Money } from '../shared/money';

type Position = ApiSchemas['LendingCollectionPosition'];
type Transfer = ApiSchemas['LendingCollectionTransfer'];

const COMPONENTS = ['INTEREST', 'FEE', 'PENALTY', 'TAX'] as const;
const STATUSES = ['POSTED', 'REVERSED'] as const;

/**
 * Collected interest, fees, penalties and tax moved out of the provider's
 * fund. What can be transferred is the ledger's balance; every transfer is
 * made at the bank first and recorded here under maker–checker.
 */
export function CollectionTransfers({
  providerId,
  url,
}: Readonly<{ providerId: string; url: UrlState }>) {
  const t = useTranslations('lending.accounting.transfers');
  const ta = useTranslations('lending.accounting');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { can } = usePermissions();
  const defaults = { from: isoToday(-365), to: isoToday() };
  const range = rangeOf(url, defaults);
  const filter = {
    providerId,
    ...range,
    component: url.get('component'),
    status: url.get('status'),
  };
  const positions = useCollectionPositions(providerId);
  const transfers = useCollectionTransfers({ ...filter, page: url.page, pageSize: url.pageSize });
  const reverse = useReverseCollectionTransfer();
  const [recording, setRecording] = useState<Position | null>(null);
  const [reversing, setReversing] = useState<Transfer | null>(null);
  const mayRequest = can(lp('accounting', 'create'));

  const columns: DataTableColumn<Transfer>[] = [
    {
      id: 'date',
      header: t('transferredOn'),
      hideable: false,
      cell: (r) => formatDate(r.transferredOn, locale),
    },
    { id: 'component', header: t('what'), cell: (r) => t(`components.${r.component}`) },
    {
      id: 'amount',
      header: ta('amount'),
      align: 'end',
      cell: (r) => <Money value={r.amount} strong muted={r.status === 'REVERSED'} />,
    },
    {
      id: 'reference',
      header: t('reference'),
      cell: (r) => (
        <div className="min-w-0">
          <p className="truncate font-mono">{r.reference}</p>
          <p className="truncate text-xs text-muted-foreground">{r.journalNo}</p>
        </div>
      ),
    },
    {
      id: 'accounts',
      header: t('accounts'),
      hideOnMobile: true,
      cell: (r) =>
        r.fromAccount ? (
          <span className="font-mono text-xs">
            {r.fromAccount} → {r.toAccount}
          </span>
        ) : (
          '—'
        ),
    },
    {
      id: 'people',
      header: t('people'),
      hideOnMobile: true,
      cell: (r) => (
        <span className="text-xs">{t('by', { maker: r.requestedBy, checker: r.approvedBy })}</span>
      ),
    },
    {
      id: 'status',
      header: t('status'),
      cell: (r) => (
        <div>
          <Badge tone={r.status === 'POSTED' ? 'success' : 'neutral'}>
            {t(`statuses.${r.status}`)}
          </Badge>
          {r.reversalReason ? (
            <p className="mt-1 max-w-56 text-xs text-muted-foreground">{r.reversalReason}</p>
          ) : null}
        </div>
      ),
    },
    {
      id: 'actions',
      header: '',
      align: 'end',
      hideable: false,
      cell: (r) =>
        mayRequest && r.status === 'POSTED' ? (
          <Button type="button" size="sm" variant="ghost" onClick={() => setReversing(r)}>
            <Undo2 aria-hidden />
            {t('reverse')}
          </Button>
        ) : null,
    },
  ];

  return (
    <>
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('help')}</p>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {positions.isPending
          ? COMPONENTS.map((c) => <Skeleton key={c} className="h-36 w-full" />)
          : (positions.data ?? []).map((p) => (
              <PositionCard
                key={p.component}
                position={p}
                onRecord={mayRequest ? () => setRecording(p) : undefined}
              />
            ))}
      </div>
      <LendingTable
        tableId="lending-collection-transfers"
        caption={t('title')}
        query={transfers}
        url={url}
        columns={columns}
        getRowId={(r) => r.id}
        emptyTitle={t('empty')}
        filters={
          <>
            <DateRangeFilter url={url} defaults={defaults} />
            <FilterSelect
              label={t('what')}
              value={url.get('component')}
              onChange={(component) => url.filter({ component })}
              allLabel={tc('all')}
              options={COMPONENTS.map((c) => ({ value: c, label: t(`components.${c}`) }))}
            />
            <FilterSelect
              label={t('status')}
              value={url.get('status')}
              onChange={(status) => url.filter({ status })}
              allLabel={tc('all')}
              options={STATUSES.map((s) => ({ value: s, label: t(`statuses.${s}`) }))}
            />
          </>
        }
        actions={
          <ExportMenu
            path="/accounting/transfers/export"
            query={filter}
            fallbackName="collection-transfers"
          >
            {ta('export')}
          </ExportMenu>
        }
      />
      {recording ? (
        <RecordTransfer
          key={recording.component}
          providerId={providerId}
          position={recording}
          onClose={() => setRecording(null)}
        />
      ) : null}
      {reversing ? (
        <ActionDialog
          key={reversing.id}
          open
          onOpenChange={(open) => (open ? undefined : setReversing(null))}
          title={t('reverseTitle', { reference: reversing.reference })}
          description={t('reverseHelp')}
          needsApproval
          successMessage={t('reversed')}
          fields={[
            {
              name: 'reason',
              label: t('reason'),
              kind: 'textarea',
              required: true,
              minLength: 5,
              maxLength: 500,
            },
          ]}
          onSubmit={(v) => reverse.mutateAsync({ id: reversing.id, reason: v.reason! })}
          onDone={() => setReversing(null)}
        />
      ) : null}
    </>
  );
}

function PositionCard({
  position,
  onRecord,
}: Readonly<{ position: Position; onRecord?: () => void }>) {
  const t = useTranslations('lending.accounting.transfers');
  const money = useMoney();
  return (
    <Card className="flex flex-col gap-2 p-4">
      <p className="text-sm font-semibold">{t(`components.${position.component}`)}</p>
      <div>
        <p className="text-2xl font-bold tabular">{money(position.available)}</p>
        <p className="text-xs text-muted-foreground">
          {position.available < 0 ? t('owedBack') : t('available')}
        </p>
      </div>
      <p className="text-xs text-muted-foreground">
        {t('transferred', { amount: money(position.transferred) })}
      </p>
      {position.pendingApprovalId ? (
        <Link
          href={`/approvals?id=${position.pendingApprovalId}`}
          className="mt-auto text-sm text-primary-text hover:underline"
        >
          {t('waiting')}
        </Link>
      ) : onRecord ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-auto self-start"
          disabled={position.available <= 0}
          onClick={onRecord}
        >
          <ArrowRightLeft aria-hidden />
          {t('record')}
        </Button>
      ) : null}
    </Card>
  );
}

function RecordTransfer({
  providerId,
  position,
  onClose,
}: Readonly<{ providerId: string; position: Position; onClose: () => void }>) {
  const t = useTranslations('lending.accounting.transfers');
  const ta = useTranslations('lending.accounting');
  const money = useMoney();
  const request = useRequestCollectionTransfer();
  return (
    <ActionDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={t('recordTitle', { what: t(`components.${position.component}`) })}
      description={t('recordHelp', { amount: money(position.available) })}
      needsApproval
      successMessage={t('done')}
      fields={[
        {
          name: 'amount',
          label: ta('amount'),
          kind: 'amount',
          required: true,
          defaultValue: minorToInput(position.available),
        },
        {
          name: 'transferredOn',
          label: t('transferredOn'),
          kind: 'date',
          required: true,
          defaultValue: isoToday(),
        },
        {
          name: 'reference',
          label: t('reference'),
          required: true,
          minLength: 3,
          maxLength: 60,
          placeholder: 'FT26330ABCDE',
        },
        {
          name: 'fromAccount',
          label: t('fromAccount'),
          required: true,
          minLength: 3,
          maxLength: 60,
          defaultValue: position.lastAccounts?.fromAccount ?? '',
        },
        {
          name: 'toAccount',
          label: t('toAccount'),
          required: true,
          minLength: 3,
          maxLength: 60,
          defaultValue: position.lastAccounts?.toAccount ?? '',
        },
        { name: 'note', label: ta('note'), maxLength: 200 },
      ]}
      onSubmit={(v) =>
        request.mutateAsync({
          providerId,
          component: position.component,
          amount: v.amount!,
          reference: v.reference!,
          fromAccount: v.fromAccount!,
          toAccount: v.toAccount!,
          transferredOn: v.transferredOn!,
          note: v.note || undefined,
        })
      }
      onDone={onClose}
    />
  );
}
