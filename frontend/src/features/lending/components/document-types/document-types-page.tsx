'use client';

import { FileStack, Pencil, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useWatch, useFormContext } from 'react-hook-form';
import { z } from 'zod';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { FormGrid, TextField } from '@/shared/ui/form';
import { NumberField, SelectField, SwitchField, TextareaField } from '@/shared/ui/form-fields';
import { PageHeader } from '@/shared/ui/page-header';
import { useDocumentTypes, useProviders, useSaveDocumentType } from '../../hooks/use-catalogue';
import { useMoney } from '../../hooks/use-money';
import { useMyScope } from '../../hooks/use-my-scope';
import { lp } from '../../permissions';
import { EntityFormDialog } from '../shared/entity-form-dialog';
import { LendingStatus } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';

type DocumentType = ApiSchemas['LendingDocumentType'];
const KINDS = ['FILE', 'IMAGE', 'PDF', 'TEXT'] as const;

const schema = z
  .object({
    scope: z.enum(['GLOBAL', 'PRODUCT']),
    providerId: z.string(),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(300),
    kind: z.enum(KINDS),
    requiresExpiry: z.boolean(),
    /** Asked only by products lending more than this; empty: by every product. */
    askAboveAmount: z
      .string()
      .trim()
      .refine((v) => v === '' || (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0), {
        message: 'Enter a positive amount with at most two decimals, or leave it empty.',
      }),
    sortOrder: z.number().int().min(0).max(999),
    status: z.enum(['ACTIVE', 'INACTIVE']),
  })
  .refine((v) => v.scope === 'GLOBAL' || v.providerId !== '', {
    path: ['providerId'],
    message: 'Choose the provider that asks for it.',
  });
type Values = z.input<typeof schema>;

/**
 * What borrowers are asked to give: the bank's documents (everyone, once) and
 * each provider's (for its products). Either may be asked only by products
 * lending more than an amount, so a small starter product asks for less.
 * Reviewed under Documents.
 */
export function DocumentTypesPage() {
  const t = useTranslations('lending.documentTypes');
  const { can } = usePermissions();
  const types = useDocumentTypes();
  const scope = useMyScope();
  const save = useSaveDocumentType();
  const money = useMoney();
  const [editing, setEditing] = useState<DocumentType | 'new' | null>(null);
  const type = editing === 'new' ? null : editing;
  const ownProvider = scope.data?.providerId ?? null;

  const columns: DataTableColumn<DocumentType>[] = [
    {
      id: 'name',
      header: t('fields.name'),
      hideable: false,
      cell: (d) => (
        <div className="min-w-0">
          <p className="truncate font-semibold">{d.name}</p>
          {d.description ? (
            <p className="truncate text-xs text-muted-foreground">{d.description}</p>
          ) : null}
        </div>
      ),
    },
    { id: 'owner', header: t('fields.owner'), cell: (d) => d.providerName ?? t('bank') },
    { id: 'kind', header: t('fields.kind'), cell: (d) => t(`kinds.${d.kind}`) },
    {
      id: 'products',
      header: t('usedBy'),
      hideOnMobile: true,
      cell: (d) =>
        d.scope === 'GLOBAL' && d.askAboveAmount ? (
          <span className="text-muted-foreground">
            {t('aboveAmount', { amount: money(Math.round(Number(d.askAboveAmount) * 100)) })}
          </span>
        ) : d.products.length ? (
          <span className="flex flex-wrap gap-1">
            {d.products.map((p) => (
              <Badge key={p.name} tone="neutral">
                {p.name}
              </Badge>
            ))}
          </span>
        ) : (
          <span className="text-muted-foreground">
            {d.scope === 'GLOBAL' ? t('everyone') : t('noProductYet')}
          </span>
        ),
    },
    {
      id: 'approved',
      header: t('approved'),
      align: 'end',
      hideOnMobile: true,
      cell: (d) => d.approvedDocuments,
    },
    {
      id: 'status',
      header: t('fields.status'),
      width: 120,
      cell: (d) => <LendingStatus status={d.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        icon={<FileStack />}
        title={t('title')}
        description={t('description')}
        actions={
          can(lp('document-types', 'create')) ? (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {t('new')}
            </Button>
          ) : undefined
        }
      />
      <LendingTable
        caption={t('title')}
        query={types}
        columns={columns}
        getRowId={(d) => d.id}
        emptyTitle={t('empty')}
        rowActions={(d) =>
          can(lp('document-types', 'update')) ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('edit')}
              onClick={() => setEditing(d)}
            >
              <Pencil aria-hidden />
            </Button>
          ) : null
        }
      />
      <EntityFormDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={type ? t('editTitle', { name: type.name }) : t('newTitle')}
        description={t('formHelp')}
        schema={schema}
        needsApproval
        successMessage={t('saved')}
        defaults={{
          scope:
            (type?.scope as 'GLOBAL' | 'PRODUCT' | undefined) ??
            (ownProvider ? 'PRODUCT' : 'GLOBAL'),
          providerId: type?.providerId ?? ownProvider ?? '',
          name: type?.name ?? '',
          description: type?.description ?? '',
          kind: (type?.kind as (typeof KINDS)[number] | undefined) ?? 'FILE',
          requiresExpiry: type?.requiresExpiry ?? false,
          askAboveAmount: type?.askAboveAmount ?? '',
          sortOrder: type?.sortOrder ?? 0,
          status: (type?.status as 'ACTIVE' | 'INACTIVE' | undefined) ?? 'ACTIVE',
        }}
        onSubmit={(v, reason) =>
          save.mutateAsync({
            id: type?.id,
            version: type?.version,
            input: {
              ...v,
              providerId: v.scope === 'GLOBAL' ? null : v.providerId,
              askAboveAmount: v.askAboveAmount.trim() || null,
            },
            reason,
          })
        }
      >
        {() => <DocumentTypeFields editing={!!type} scoped={!!ownProvider} />}
      </EntityFormDialog>
    </>
  );
}

function DocumentTypeFields({ editing, scoped }: Readonly<{ editing: boolean; scoped: boolean }>) {
  const t = useTranslations('lending.documentTypes');
  const providers = useProviders();
  const scope = useWatch({ control: useFormContext<Values>().control, name: 'scope' });
  return (
    <FormGrid columns={2}>
      <SelectField<Values>
        name="scope"
        label={t('fields.owner')}
        disabled={editing || scoped}
        options={[
          { value: 'GLOBAL', label: t('bankEveryone') },
          { value: 'PRODUCT', label: t('providerProducts') },
        ]}
      />
      {scope === 'PRODUCT' ? (
        <SelectField<Values>
          name="providerId"
          label={t('fields.provider')}
          required
          disabled={editing || scoped}
          options={(providers.data ?? []).map((p) => ({ value: p.id, label: p.name }))}
        />
      ) : (
        <span />
      )}
      <TextField<Values> name="name" label={t('fields.name')} required />
      <SelectField<Values>
        name="kind"
        label={t('fields.kind')}
        disabled={editing}
        options={KINDS.map((k) => ({ value: k, label: t(`kinds.${k}`) }))}
      />
      <TextareaField<Values>
        name="description"
        label={t('fields.description')}
        className="col-span-full"
        rows={2}
      />
      <SwitchField<Values>
        name="requiresExpiry"
        label={t('fields.requiresExpiry')}
        description={t('fields.requiresExpiryHelp')}
        className="col-span-full"
      />
      <TextField<Values>
        name="askAboveAmount"
        label={t('fields.askAboveAmount')}
        description={
          scope === 'PRODUCT'
            ? t('fields.askAboveAmountHelpProvider')
            : t('fields.askAboveAmountHelp')
        }
        inputMode="decimal"
        className="col-span-full"
      />
      <NumberField<Values> name="sortOrder" label={t('fields.sortOrder')} />
      <SelectField<Values>
        name="status"
        label={t('fields.status')}
        options={[
          { value: 'ACTIVE', label: t('statusActive') },
          { value: 'INACTIVE', label: t('statusInactive') },
        ]}
      />
    </FormGrid>
  );
}
