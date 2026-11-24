'use client';

import { Pencil, Percent, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { z } from 'zod';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { FormGrid, TextField } from '@/shared/ui/form';
import { SelectField, SwitchField } from '@/shared/ui/form-fields';
import { PageHeader } from '@/shared/ui/page-header';
import { useSaveTax, useTaxes } from '../../hooks/use-catalogue';
import { lp } from '../../permissions';
import { EntityFormDialog } from '../shared/entity-form-dialog';
import { LendingStatus } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';

type Tax = ApiSchemas['LendingTax'];

const schema = z.object({
  name: z.string().trim().min(2).max(100),
  ratePercent: z
    .string()
    .trim()
    .regex(/^\d{1,3}(\.\d{1,4})?$/, 'A percentage such as 15 or 2.5.'),
  appliesToFee: z.boolean(),
  appliesToInterest: z.boolean(),
  appliesToPenalty: z.boolean(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
});
type Values = z.input<typeof schema>;

/** Taxes charged on fees, interest and penalties. Loans keep the tax they were granted with. */
export function TaxesPage() {
  const t = useTranslations('lending.taxes');
  const { can } = usePermissions();
  const taxes = useTaxes();
  const save = useSaveTax();
  const [editing, setEditing] = useState<Tax | 'new' | null>(null);
  const tax = editing === 'new' ? null : editing;

  const columns: DataTableColumn<Tax>[] = [
    {
      id: 'name',
      header: t('fields.name'),
      hideable: false,
      cell: (x) => <span className="font-semibold">{x.name}</span>,
    },
    {
      id: 'rate',
      header: t('fields.rate'),
      align: 'end',
      cell: (x) => <span className="tabular">{x.ratePercent}%</span>,
    },
    {
      id: 'applies',
      header: t('appliesTo'),
      cell: (x) => (
        <span className="flex flex-wrap gap-1">
          {x.appliesToFee ? <Badge tone="neutral">{t('fields.fee')}</Badge> : null}
          {x.appliesToInterest ? <Badge tone="neutral">{t('fields.interest')}</Badge> : null}
          {x.appliesToPenalty ? <Badge tone="neutral">{t('fields.penalty')}</Badge> : null}
        </span>
      ),
    },
    {
      id: 'status',
      header: t('fields.status'),
      width: 120,
      cell: (x) => <LendingStatus status={x.status} />,
    },
  ];

  return (
    <>
      <PageHeader
        icon={<Percent />}
        title={t('title')}
        description={t('description')}
        actions={
          can(lp('taxes', 'create')) ? (
            <Button onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {t('new')}
            </Button>
          ) : undefined
        }
      />
      <LendingTable
        caption={t('title')}
        query={taxes}
        columns={columns}
        getRowId={(x) => x.id}
        emptyTitle={t('empty')}
        rowActions={(x) =>
          can(lp('taxes', 'update')) ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('edit')}
              onClick={() => setEditing(x)}
            >
              <Pencil aria-hidden />
            </Button>
          ) : null
        }
      />
      <EntityFormDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        title={tax ? t('editTitle', { name: tax.name }) : t('newTitle')}
        description={t('formHelp')}
        size="md"
        schema={schema}
        needsApproval
        successMessage={t('saved')}
        defaults={{
          name: tax?.name ?? '',
          ratePercent: tax?.ratePercent ?? '15',
          appliesToFee: tax?.appliesToFee ?? true,
          appliesToInterest: tax?.appliesToInterest ?? false,
          appliesToPenalty: tax?.appliesToPenalty ?? false,
          status: (tax?.status as 'ACTIVE' | 'INACTIVE' | undefined) ?? 'ACTIVE',
        }}
        onSubmit={(input, reason) =>
          save.mutateAsync({ id: tax?.id, version: tax?.version, input, reason })
        }
      >
        {() => (
          <FormGrid columns={2}>
            <TextField<Values> name="name" label={t('fields.name')} required />
            <TextField<Values>
              name="ratePercent"
              label={t('fields.rate')}
              required
              inputMode="decimal"
            />
            <SwitchField<Values>
              name="appliesToFee"
              label={t('fields.fee')}
              className="col-span-full"
            />
            <SwitchField<Values>
              name="appliesToInterest"
              label={t('fields.interest')}
              className="col-span-full"
            />
            <SwitchField<Values>
              name="appliesToPenalty"
              label={t('fields.penalty')}
              className="col-span-full"
            />
            <SelectField<Values>
              name="status"
              label={t('fields.status')}
              options={[
                { value: 'ACTIVE', label: t('statusActive') },
                { value: 'INACTIVE', label: t('statusInactive') },
              ]}
            />
          </FormGrid>
        )}
      </EntityFormDialog>
    </>
  );
}
