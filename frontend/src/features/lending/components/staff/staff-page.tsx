'use client';

import { Building2, MapPin, UserCog } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import { useUsers } from '@/features/users/hooks/use-users';
import type { ApiSchemas } from '@/shared/api';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Alert, Skeleton } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { signInLabel } from '@/shared/lib/phone';
import { useSetStaffScope, useStaffScopes, useStaffUnits } from '../../hooks/use-staff';
import { useUrlState } from '../../hooks/use-url-state';
import { ActionDialog } from '../shared/action-dialog';
import { LendingTable } from '../shared/lending-table';
import { UnitsDialog } from './units-dialog';

type User = ApiSchemas['User'];
const PLATFORM = '__platform__';

/**
 * Staff, and the lending provider, branches and districts each works for. A
 * provider's staff only ever see that provider's applications, loans, borrowers
 * and approval queue, branch staff those of their branches; staff without
 * either are platform staff. Changing it ends the person's sessions, so the new
 * scope applies at once.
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
  // The provider choices come with the staff units, not the lending catalogue:
  // who may change scopes need not be allowed to read the products.
  const choices = useStaffUnits(can('users:update'));
  const assign = useSetStaffScope();
  const [editing, setEditing] = useState<User | null>(null);
  const [placing, setPlacing] = useState<User | null>(null);
  // Until the scopes of this page are here, nobody's may be shown or changed as "none".
  const known = scopes.isSuccess && !scopes.isPlaceholderData;
  const scopeOf = (userId: string) => scopes.data?.find((s) => s.userId === userId) ?? null;

  const columns: DataTableColumn<User>[] = [
    {
      id: 'user',
      header: t('person'),
      hideable: false,
      cell: (u) => (
        <div className="min-w-0">
          <p className="truncate font-semibold">{u.fullName}</p>
          <p className="truncate text-xs text-muted-foreground tabular">
            {signInLabel(u.username)}
          </p>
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
        if (!known) return <Skeleton className="h-4 w-24" />;
        const scope = scopeOf(u.id);
        return scope?.providerId ? (
          <span className="inline-flex items-center gap-1.5">
            <Building2 className="size-4 text-muted-foreground" aria-hidden />
            {scope.providerName ?? scope.providerId}
          </span>
        ) : (
          <span className="text-muted-foreground">{t('platform')}</span>
        );
      },
    },
    {
      id: 'units',
      header: t('branches'),
      cell: (u) => {
        if (!known) return <Skeleton className="h-4 w-24" />;
        const units = scopeOf(u.id)?.units ?? [];
        if (units.length === 0)
          return <span className="text-muted-foreground">{t('everyBranch')}</span>;
        const names = units.map((unit) =>
          unit.kind === 'DISTRICT'
            ? t('district', { name: unit.name ?? unit.code })
            : (unit.name ?? unit.code),
        );
        return (
          <span className="inline-flex items-center gap-1.5" title={names.join(', ')}>
            <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            {names.length > 2
              ? t('andMore', { names: names.slice(0, 2).join(', '), count: names.length - 2 })
              : names.join(', ')}
          </span>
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
        query={{
          ...users,
          isFetching: users.isFetching || scopes.isFetching,
          // Refresh reads what they work for again too, not only who they are.
          refetch: () => Promise.all([users.refetch(), ids.length ? scopes.refetch() : null]),
        }}
        url={url}
        columns={columns}
        getRowId={(u) => u.id}
        search={t('search')}
        rowActions={(u) =>
          can('users:update') ? (
            <>
              <Button
                size="sm"
                variant="outline"
                aria-label={t('changeFor', { name: u.fullName })}
                disabled={!known}
                onClick={() => setEditing(u)}
              >
                {t('change')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                aria-label={t('changeBranchesFor', { name: u.fullName })}
                disabled={!known}
                onClick={() => setPlacing(u)}
              >
                {t('changeBranches')}
              </Button>
            </>
          ) : null
        }
      />
      {placing ? (
        <UnitsDialog
          key={placing.id}
          user={placing}
          current={scopeOf(placing.id)?.units ?? []}
          onClose={() => setPlacing(null)}
        />
      ) : null}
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
              ...(choices.data?.providers ?? []).map((p) => ({ value: p.id, label: p.name })),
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
