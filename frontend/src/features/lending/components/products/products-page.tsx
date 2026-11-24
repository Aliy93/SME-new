'use client';

import { ListChecks, Package, Plus } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { PageHeader } from '@/shared/ui/page-header';
import { useProducts } from '../../hooks/use-catalogue';
import { lp } from '../../permissions';
import { LendingStatus } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';
import { ProviderIcon } from '../shared/provider-icon';

type Product = ApiSchemas['LendingProductListItem'];

/** Loan products: drafts until a checker activates them; loans keep the terms they were granted on. */
export function ProductsPage() {
  const t = useTranslations('lending.products');
  const router = useRouter();
  const { can } = usePermissions();
  const products = useProducts();

  const columns: DataTableColumn<Product>[] = [
    {
      id: 'product',
      header: t('fields.name'),
      hideable: false,
      cell: (p) => (
        <span className="flex min-w-0 items-center gap-2">
          {p.provider ? <ProviderIcon icon={p.provider.icon} color={p.provider.colorHex} /> : null}
          <span className="min-w-0">
            <span className="block truncate font-semibold">{p.name}</span>
            <span className="block truncate text-xs text-muted-foreground">
              <span className="font-mono">{p.code}</span> · {p.provider?.name}
            </span>
          </span>
        </span>
      ),
    },
    {
      id: 'range',
      header: t('range'),
      cell: (p) => (
        <span className="tabular">
          {p.minAmount} – {p.maxAmount}
        </span>
      ),
    },
    {
      id: 'term',
      header: t('term'),
      hideOnMobile: true,
      cell: (p) => t('termValue', { days: p.durationDays, count: p.installmentCount }),
    },
    {
      id: 'pricing',
      header: t('pricing'),
      hideOnMobile: true,
      className: 'text-xs',
      cell: (p) => `${p.serviceFee} · ${p.interest}`,
    },
    {
      id: 'loans',
      header: t('loans'),
      align: 'end',
      hideOnMobile: true,
      cell: (p) => `${p.openLoanCount} / ${p.loanCount}`,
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
        icon={<Package />}
        title={t('title')}
        description={t('description')}
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/admin/products/eligibility-lists">
                <ListChecks aria-hidden />
                {t('lists')}
              </Link>
            </Button>
            {can(lp('products', 'create')) ? (
              <Button asChild>
                <Link href="/admin/products/new">
                  <Plus aria-hidden />
                  {t('new')}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />
      <LendingTable
        caption={t('title')}
        query={products}
        columns={columns}
        getRowId={(p) => p.id}
        onRowClick={(p) => router.push(`/admin/products/${p.id}`)}
        emptyTitle={t('empty')}
      />
    </>
  );
}
