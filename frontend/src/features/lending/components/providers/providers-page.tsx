'use client';

import { Building2, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { PageHeader } from '@/shared/ui/page-header';
import { useProviders } from '../../hooks/use-catalogue';
import { lp } from '../../permissions';
import { LendingStatus } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';
import { Money } from '../shared/money';
import { ProviderIcon } from '../shared/provider-icon';
import { ProviderFormDialog } from './provider-form-dialog';

type Provider = ApiSchemas['LendingProviderListItem'];

/** The lenders on the platform, each with its own fund and books. */
export function ProvidersPage() {
  const t = useTranslations('lending.providers');
  const router = useRouter();
  const { can } = usePermissions();
  const providers = useProviders();
  const [creating, setCreating] = useState(false);

  const columns: DataTableColumn<Provider>[] = [
    {
      id: 'provider',
      header: t('fields.name'),
      hideable: false,
      cell: (p) => (
        <span className="flex min-w-0 items-center gap-2">
          <ProviderIcon icon={p.icon} color={p.colorHex} />
          <span className="min-w-0">
            <span className="block truncate font-semibold">{p.name}</span>
            <span className="block font-mono text-xs text-muted-foreground">{p.code}</span>
          </span>
        </span>
      ),
    },
    { id: 'products', header: t('products'), align: 'end', cell: (p) => p.figures.productCount },
    { id: 'cash', header: t('cash'), align: 'end', cell: (p) => <Money value={p.figures.cash} /> },
    {
      id: 'reserved',
      header: t('reserved'),
      align: 'end',
      hideOnMobile: true,
      cell: (p) => <Money value={p.reservedFunds} muted />,
    },
    {
      id: 'receivable',
      header: t('lentOut'),
      align: 'end',
      hideOnMobile: true,
      cell: (p) => <Money value={p.figures.loansReceivable} />,
    },
    {
      id: 'npl',
      header: t('fields.nplThreshold'),
      align: 'end',
      hideOnMobile: true,
      cell: (p) => p.nplThresholdDays,
    },
    {
      id: 'status',
      header: t('fields.status'),
      width: 120,
      cell: (p) => <LendingStatus status={p.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        icon={<Building2 />}
        title={t('title')}
        description={t('description')}
        actions={
          can(lp('providers', 'create')) ? (
            <Button onClick={() => setCreating(true)}>
              <Plus aria-hidden />
              {t('new')}
            </Button>
          ) : undefined
        }
      />
      <LendingTable
        caption={t('title')}
        query={providers}
        columns={columns}
        getRowId={(p) => p.id}
        onRowClick={(p) => router.push(`/admin/providers/${p.id}`)}
        emptyTitle={t('empty')}
      />
      <ProviderFormDialog open={creating} onOpenChange={setCreating} provider={null} />
    </>
  );
}
