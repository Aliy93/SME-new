'use client';

import { useTranslations } from 'next-intl';
import { useFormContext, useWatch } from 'react-hook-form';
import { z } from 'zod';
import type { ApiSchemas } from '@/shared/api';
import { FileUpload } from '@/shared/ui/file-upload';
import { FormGrid, TextField } from '@/shared/ui/form';
import { NumberField, SelectField } from '@/shared/ui/form-fields';
import { Label } from '@/shared/ui/input';
import { toast } from '@/shared/ui/toaster';
import { useSaveProvider, type ProviderInput } from '../../hooks/use-catalogue';
import { EntityFormDialog } from '../shared/entity-form-dialog';
import { MAX_PROVIDER_ICON_BYTES, PROVIDER_ICONS, ProviderIcon } from '../shared/provider-icon';
import { useUploadLabels } from '../shared/use-upload-labels';
import { contrastRatio, MIN_CONTRAST, textOn } from '../../lib/colour';

type Provider = ApiSchemas['LendingProvider'];

const account = z
  .string()
  .trim()
  .max(34)
  .regex(/^[0-9A-Za-z]*$/, 'Letters and digits only.');

const schema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .regex(/^[A-Z0-9_-]+$/, 'Capital letters, digits, - and _ only.'),
  name: z.string().trim().min(2).max(100),
  colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A colour such as #0E7C66.'),
  icon: z.string().min(1).max(100_000),
  displayOrder: z.number().int().min(0).max(999),
  nplThresholdDays: z.number().int().min(1).max(3650),
  fundingAccountNo: account,
  collectionAccountNo: account,
  status: z.enum(['ACTIVE', 'INACTIVE']),
  /** New providers only: the capital it starts with, and the bank's reference for the transfer. */
  initialCapital: z
    .string()
    .trim()
    .regex(/^(\d+(\.\d{1,2})?)?$/, 'A positive amount with at most two decimals.'),
  capitalReference: z
    .string()
    .trim()
    .max(60)
    .regex(/^[\w./:-]*$/, 'Letters, digits and . / : - _ only.'),
});
const createSchema = schema.superRefine((v, ctx) => {
  if (v.initialCapital && Number(v.initialCapital) <= 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['initialCapital'],
      message: 'Enter an amount above zero.',
    });
  }
  if (v.initialCapital && v.capitalReference.length < 3) {
    ctx.addIssue({
      code: 'custom',
      path: ['capitalReference'],
      message: 'Enter the bank reference of the capital transfer.',
    });
  }
});
type Values = z.input<typeof schema>;

/** Create or change a lending provider (both wait for a checker); a new one may bring its capital. */
export function ProviderFormDialog({
  open,
  onOpenChange,
  provider,
}: Readonly<{ open: boolean; onOpenChange: (open: boolean) => void; provider: Provider | null }>) {
  const t = useTranslations('lending.providers');
  const save = useSaveProvider();
  return (
    <EntityFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={provider ? t('form.editTitle', { name: provider.name }) : t('form.newTitle')}
      description={t('form.help')}
      schema={provider ? schema : createSchema}
      needsApproval
      successMessage={t('form.saved')}
      defaults={{
        code: provider?.code ?? '',
        name: provider?.name ?? '',
        colorHex: provider?.colorHex ?? '#0E7C66',
        icon: provider?.icon ?? 'Landmark',
        displayOrder: provider?.displayOrder ?? 0,
        nplThresholdDays: provider?.nplThresholdDays ?? 90,
        fundingAccountNo: provider?.fundingAccountNo ?? '',
        collectionAccountNo: provider?.collectionAccountNo ?? '',
        status: (provider?.status as 'ACTIVE' | 'INACTIVE' | undefined) ?? 'ACTIVE',
        initialCapital: '',
        capitalReference: '',
      }}
      onSubmit={({ initialCapital, capitalReference, ...values }, reason) => {
        const input: ProviderInput = {
          ...values,
          fundingAccountNo: values.fundingAccountNo || null,
          collectionAccountNo: values.collectionAccountNo || null,
        };
        // Capital comes with a new provider only; later movements go through Accounting → Capital.
        if (!provider && initialCapital) {
          input.initialCapital = initialCapital;
          input.capitalReference = capitalReference;
        }
        return save.mutateAsync({ id: provider?.id, version: provider?.version, input, reason });
      }}
    >
      {() => (
        <FormGrid columns={2}>
          <TextField<Values>
            name="code"
            label={t('fields.code')}
            required
            disabled={!!provider}
            className="[&_input]:font-mono"
          />
          <TextField<Values> name="name" label={t('fields.name')} required />
          <TextField<Values>
            name="fundingAccountNo"
            label={t('fields.fundingAccount')}
            description={t('fields.fundingHelp')}
            className="[&_input]:font-mono"
          />
          <TextField<Values>
            name="collectionAccountNo"
            label={t('fields.collectionAccount')}
            description={t('fields.collectionHelp')}
            className="[&_input]:font-mono"
          />
          <NumberField<Values>
            name="nplThresholdDays"
            label={t('fields.nplThreshold')}
            description={t('fields.nplHelp')}
            required
          />
          {provider ? null : (
            <>
              <TextField<Values>
                name="initialCapital"
                label={t('fields.initialCapital')}
                description={t('fields.initialCapitalHelp')}
                inputMode="decimal"
                autoComplete="off"
              />
              <TextField<Values>
                name="capitalReference"
                label={t('fields.capitalReference')}
                description={t('fields.capitalReferenceHelp')}
                autoComplete="off"
                className="[&_input]:font-mono"
              />
            </>
          )}
          <NumberField<Values> name="displayOrder" label={t('fields.displayOrder')} />
          <TextField<Values>
            name="colorHex"
            label={t('fields.color')}
            type="color"
            className="[&_input]:h-10 [&_input]:p-1"
          />
          <ColorPreview />
          <SelectField<Values>
            name="status"
            label={t('fields.status')}
            options={[
              { value: 'ACTIVE', label: t('statusActive') },
              { value: 'INACTIVE', label: t('statusInactive') },
            ]}
          />
          <IconPicker />
        </FormGrid>
      )}
    </EntityFormDialog>
  );
}

/** One of the named icons, or an uploaded image (PNG, JPG, WEBP or SVG, inlined). */
function IconPicker() {
  const t = useTranslations('lending.providers');
  const form = useFormContext<Values>();
  const icon = useWatch({ control: form.control, name: 'icon' });
  const color = useWatch({ control: form.control, name: 'colorHex' });
  const labels = useUploadLabels(t('fields.iconHint'));
  return (
    <div className="col-span-full space-y-2">
      <Label>{t('fields.icon')}</Label>
      <div className="flex flex-wrap items-center gap-2">
        {Object.keys(PROVIDER_ICONS).map((name) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            aria-pressed={icon === name}
            onClick={() => form.setValue('icon', name, { shouldDirty: true })}
            className={
              icon === name
                ? 'rounded-control border-2 border-primary p-2'
                : 'rounded-control border border-border p-2 hover:bg-hover'
            }
          >
            <ProviderIcon icon={name} color={color} />
          </button>
        ))}
        {icon.startsWith('data:') ? (
          <span className="rounded-control border-2 border-primary p-2">
            <ProviderIcon icon={icon} />
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{t('fields.iconUpload')}</p>
      <FileUpload
        value={[]}
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        maxSizeBytes={MAX_PROVIDER_ICON_BYTES}
        labels={labels}
        onChange={async (files) => {
          const file = files[0];
          if (!file) return;
          const uri = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error ?? new Error('read failed'));
            reader.readAsDataURL(file);
          }).catch(() => null);
          if (!uri) {
            toast.error(t('fields.iconUnreadable'));
            return;
          }
          form.setValue('icon', uri, { shouldDirty: true });
        }}
      />
    </div>
  );
}

/**
 * The lender card as borrowers will see it: the app puts dark or white text
 * on the colour, whichever reads better, and the ratio shows how well.
 */
function ColorPreview() {
  const t = useTranslations('lending.providers');
  const color = useWatch<Values, 'colorHex'>({ name: 'colorHex' });
  const name = useWatch<Values, 'name'>({ name: 'name' });
  if (!/^#[0-9a-fA-F]{6}$/.test(color ?? '')) return null;
  const ink = textOn(color);
  const ratio = contrastRatio(color, ink);
  return (
    <div className="col-span-full space-y-1">
      <Label>{t('fields.colorPreview')}</Label>
      <div className="rounded-surface p-4" style={{ background: color, color: ink }}>
        <p className="text-sm font-semibold">{name || t('fields.name')}</p>
        <p className="text-2xl font-bold tabular">1,000.00</p>
      </div>
      <p className={ratio < MIN_CONTRAST ? 'text-xs text-danger' : 'text-xs text-muted-foreground'}>
        {t(ratio < MIN_CONTRAST ? 'fields.colorLowContrast' : 'fields.colorContrast', {
          ratio: ratio.toFixed(1),
        })}
      </p>
    </div>
  );
}
