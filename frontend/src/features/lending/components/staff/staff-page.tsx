'use client';

import { Building2, UserCog } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import { useUsers } from '@/features/users/hooks/use-users';
import type { ApiSchemas } from '@/shared/api';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Alert } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { useProviders } from '../../hooks/use-catalogue';
import { useSetStaffScope, useStaffScopes } from '../../hooks/use-staff';
import { useUrlState } from '../../hooks/use-url-state';
import { ActionDialog } from '../shared/action-dialog';
import { LendingTable } from '../shared/lending-table';

type User = ApiSchemas['User'];
const PLATFORM = '__platform__';

/**
 * Staff and the lending provider each works for. A provider's staff only ever
 * see that provider's applications, loans, borrowers and approval queue;
 * staff without one are platform staff. Changing it ends the person's
 * sessions, so the new scope applies at once.
 */
export function StaffPage() {
  const t = useTranslations('lending.staff');
  const { can } = usePermissions();
  const url = useUrlState();
  const users = useUsers({
    page: url.page,
    pageSize: url.pageSize,
    search: url.get('q') || undefined,
  });
  const ids = (users.data?.items ?? []).map((u) => u.id);
  const scopes = useStaffScopes(ids);
  const providers = useProviders();
  const assign = useSetStaffScope();
  const [editing, setEditing] = useState<User | null>(null);
  const scopeOf = (userId: string) => scopes.data?.find((s) => s.userId === userId) ?? null;

  const columns: DataTableColumn<User>[] = [
    {
      id: 'user',
      header: t('person'),
      hideable: false,
      cell: (u) => (
        <div className="min-w-0">
          <p className="truncate font-semibold">{u.fullName}</p>
          <p className="truncate text-xs text-muted-foreground">@{u.username}</p>
        </div>
      ),
    },
    {
      id: 'roles',
      header: t('roles'),
      hideOnMobile: true,
      cell: (u) => (
        <span className="flex flex-wrap gap-1">
          {u.roles.map((r) => (
            <Badge key={r} tone="neutral">
              {r}
            </Badge>
          ))}
        </span>
      ),
    },
    {
      id: 'provider',
      header: t('provider'),
      cell: (u) => {
        const scope = scopeOf(u.id);
        return scope ? (
          <span className="inline-flex items-center gap-1.5">
            <Building2 className="size-4 text-muted-foreground" aria-hidden />
            {scope.providerName ?? scope.providerId}
          </span>
        ) : (
          <span className="text-muted-foreground">{t('platform')}</span>
        );
      },
    },
  ];

  const current = editing ? scopeOf(editing.id) : null;
  return (
    <>
      <PageHeader icon={<UserCog />} title={t('title')} description={t('description')} />
      <Alert tone="info" className="mb-4">
        {t('help')}
      </Alert>
      <LendingTable
        caption={t('title')}
        query={users}
        url={url}
        columns={columns}
        getRowId={(u) => u.id}
        search={t('search')}
        rowActions={(u) =>
          can('users:update') ? (
            <Button size="sm" variant="outline" onClick={() => setEditing(u)}>
              {t('change')}
            </Button>
          ) : null
        }
      />
      <ActionDialog
        open={!!editing}
        onOpenChange={(open) => !open && setEditing(null)}
        title={t('dialogTitle', { name: editing?.fullName ?? '' })}
        description={t('dialogHelp')}
        successMessage={t('saved')}
        fields={[
          {
            name: 'providerId',
            label: t('provider'),
            kind: 'select',
            required: true,
            defaultValue: current?.providerId ?? PLATFORM,
            options: [
              { value: PLATFORM, label: t('platform') },
              ...(providers.data ?? []).map((p) => ({ value: p.id, label: p.name })),
            ],
          },
        ]}
        onSubmit={(v) =>
          assign.mutateAsync({
            userId: editing!.id,
            providerId: v.providerId === PLATFORM ? null : v.providerId!,
          })
        }
      />
    </>
  );
}
