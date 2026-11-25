'use client';

import { Eye, Megaphone, Pause, Pencil, Play, Plus, Send, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { describeError } from '@/shared/errors/error-messages';
import { useSaveFeedback } from '@/shared/hooks/use-save-feedback';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { Badge, type BadgeProps } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Alert } from '@/shared/ui/feedback';
import { TextField } from '@/shared/ui/form';
import { SelectField, TextareaField } from '@/shared/ui/form-fields';
import { FormGrid } from '@/shared/ui/form';
import { ConfirmDialog, Dialog, DialogContent } from '@/shared/ui/overlay';
import { toast } from '@/shared/ui/toaster';
import { useProducts, useProviders } from '../../hooks/use-catalogue';
import {
  useCampaignAction,
  useCampaignPreview,
  useCampaignRecipients,
  useCampaigns,
  useSaveCampaign,
  useSubmitCampaign,
  type CampaignDraft,
} from '../../hooks/use-messaging';
import { useMyScope } from '../../hooks/use-my-scope';
import { useUrlState, type UrlState } from '../../hooks/use-url-state';
import { displayPhone, isoToday } from '../../lib/format';
import { lp } from '../../permissions';
import { EntityFormDialog } from '../shared/entity-form-dialog';
import { FilterSelect } from '../shared/filter-select';
import { LendingTable } from '../shared/lending-table';

type Campaign = ApiSchemas['LendingSmsCampaign'];
type Recipient = ApiSchemas['LendingSmsCampaignRecipient'];
type Preview = ApiSchemas['LendingSmsCampaignPreview'];

const STATUSES = ['DRAFT', 'SENDING', 'PAUSED', 'COMPLETED', 'CANCELLED'] as const;
const GROUPS = ['ALL', 'NEVER_BORROWED', 'OPEN_LOAN', 'DUE_SOON', 'OVERDUE', 'PAID_OFF'] as const;
const RECIPIENT_STATUSES = ['QUEUED', 'SENT', 'FAILED', 'SKIPPED', 'UNKNOWN'] as const;
const TONES: Record<Campaign['status'], BadgeProps['tone']> = {
  DRAFT: 'neutral',
  SENDING: 'info',
  PAUSED: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'neutral',
};
/** A select cannot hold an empty value. */
const ANY = 'ANY';
const WITH_DAYS = new Set<string>(['DUE_SOON', 'OVERDUE']);
const WITH_PRODUCT = new Set<string>(['OPEN_LOAN', 'DUE_SOON', 'OVERDUE', 'PAID_OFF']);

const schema = z.object({
  name: z.string().trim().min(3).max(120),
  purpose: z.enum(['NOTICE', 'OFFER']),
  providerId: z.string(),
  group: z.enum(GROUPS),
  productId: z.string(),
  days: z.string().regex(/^(\d{1,3})?$/),
  bodyEn: z.string().trim().min(5).max(480),
  bodyAm: z.string().trim().min(5).max(480),
  startOn: z.string().min(10),
});
type Values = z.infer<typeof schema>;

function draftOf(v: Values): CampaignDraft {
  return {
    name: v.name,
    purpose: v.purpose,
    providerId: v.providerId === ANY ? null : v.providerId,
    audience: {
      group: v.group,
      productId: WITH_PRODUCT.has(v.group) && v.productId !== ANY ? v.productId : null,
      days: WITH_DAYS.has(v.group) ? Number(v.days) || (v.group === 'OVERDUE' ? 1 : 7) : null,
    },
    bodyEn: v.bodyEn,
    bodyAm: v.bodyAm,
    startOn: v.startOn,
  };
}

const defaultsOf = (c: Campaign | null): Values => ({
  name: c?.name ?? '',
  purpose: c?.purpose ?? 'NOTICE',
  providerId: c?.providerId ?? ANY,
  group: c?.audience.group ?? 'OPEN_LOAN',
  productId: c?.audience.productId ?? ANY,
  days: c?.audience.days ? String(c.audience.days) : '',
  bodyEn: c?.bodyEn ?? '',
  bodyAm: c?.bodyAm ?? '',
  startOn: c?.startOn && c.startOn >= isoToday() ? c.startOn : isoToday(),
});

/**
 * SMS campaigns: a message in both languages to a group of borrowers. A draft
 * is previewed, then started by a second person; it can be paused or given up
 * at any time.
 */
export function Campaigns() {
  const t = useTranslations('lending.sms.campaigns');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const locale = useLocale();
  const { can } = usePermissions();
  const url = useUrlState();
  const feedback = useSaveFeedback();
  const campaigns = useCampaigns({
    status: url.get('status'),
    page: url.page,
    pageSize: url.pageSize,
  });
  const submit = useSubmitCampaign();
  const act = useCampaignAction();
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
  const [cancelling, setCancelling] = useState<Campaign | null>(null);
  const mayCreate = can(lp('notifications.campaigns', 'create'));
  const mayUpdate = can(lp('notifications.campaigns', 'update'));
  const opened = campaigns.data?.items.find((c) => c.id === url.get('campaign')) ?? null;

  const run = async (work: () => Promise<{ message: string | null }>) => {
    try {
      const result = await work();
      if (result.message) toast.success(result.message);
    } catch (error) {
      toast.error(describeError(error, te).message);
    }
  };

  const columns: DataTableColumn<Campaign>[] = [
    {
      id: 'name',
      header: t('name'),
      hideable: false,
      cell: (c) => (
        <div className="min-w-0">
          <p className="truncate font-semibold">{c.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {c.providerName ?? t('platform')} · {t(`purposes.${c.purpose}`)}
          </p>
        </div>
      ),
    },
    {
      id: 'audience',
      header: t('to'),
      hideOnMobile: true,
      cell: (c) => t(`groups.${c.audience.group}`, { days: c.audience.days ?? 0 }),
    },
    {
      id: 'starts',
      header: t('startOn'),
      hideOnMobile: true,
      cell: (c) => formatDate(c.startOn, locale),
    },
    {
      id: 'progress',
      header: t('progress'),
      cell: (c) => {
        const total = Object.values(c.counts).reduce((sum, n) => sum + n, 0);
        return total === 0 ? '—' : t('sentOf', { sent: c.counts.SENT, total });
      },
    },
    {
      id: 'status',
      header: t('status'),
      cell: (c) =>
        c.pendingApprovalId ? (
          <Link
            href={`/approvals?id=${c.pendingApprovalId}`}
            className="text-sm text-primary-text hover:underline"
          >
            {t('waiting')}
          </Link>
        ) : (
          <Badge tone={TONES[c.status]}>{t(`statuses.${c.status}`)}</Badge>
        ),
    },
  ];

  return (
    <>
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('help')}</p>
      <LendingTable
        tableId="lending-sms-campaigns"
        caption={t('title')}
        query={campaigns}
        url={url}
        columns={columns}
        getRowId={(c) => c.id}
        emptyTitle={t('empty')}
        filters={
          <FilterSelect
            label={t('status')}
            value={url.get('status')}
            onChange={(status) => url.filter({ status })}
            allLabel={tc('all')}
            options={STATUSES.map((s) => ({ value: s, label: t(`statuses.${s}`) }))}
          />
        }
        actions={
          mayCreate ? (
            <Button type="button" size="sm" onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {t('new')}
            </Button>
          ) : null
        }
        rowActions={(c) => (
          <span className="flex items-center gap-1">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('open', { name: c.name })}
              onClick={() => url.set({ campaign: c.id })}
            >
              <Eye aria-hidden />
            </Button>
            {c.status === 'DRAFT' && !c.pendingApprovalId ? (
              <>
                {mayUpdate ? (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('edit', { name: c.name })}
                    onClick={() => setEditing(c)}
                  >
                    <Pencil aria-hidden />
                  </Button>
                ) : null}
                {mayCreate ? (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('submit', { name: c.name })}
                    onClick={() =>
                      void run(async () => {
                        const result = await submit.mutateAsync(c.id);
                        feedback(result.data, t('submitted'));
                        return { message: null };
                      })
                    }
                  >
                    <Send aria-hidden />
                  </Button>
                ) : null}
              </>
            ) : null}
            {mayUpdate && c.status === 'SENDING' ? (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('pause', { name: c.name })}
                onClick={() => void run(() => act.mutateAsync({ id: c.id, action: 'pause' }))}
              >
                <Pause aria-hidden />
              </Button>
            ) : null}
            {mayUpdate && c.status === 'PAUSED' ? (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('resume', { name: c.name })}
                onClick={() => void run(() => act.mutateAsync({ id: c.id, action: 'resume' }))}
              >
                <Play aria-hidden />
              </Button>
            ) : null}
            {mayUpdate && ['DRAFT', 'SENDING', 'PAUSED'].includes(c.status) ? (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('cancel', { name: c.name })}
                onClick={() => setCancelling(c)}
              >
                <XCircle aria-hidden />
              </Button>
            ) : null}
          </span>
        )}
      />
      <CampaignForm
        key={editing === 'new' ? 'new' : (editing?.id ?? 'none')}
        campaign={editing === 'new' ? null : editing}
        open={editing !== null}
        onClose={() => setEditing(null)}
      />
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(open) => (open ? undefined : setCancelling(null))}
        title={t('cancelTitle', { name: cancelling?.name ?? '' })}
        description={t('cancelHelp')}
        confirmLabel={t('cancelConfirm')}
        cancelLabel={tc('back')}
        tone="danger"
        onConfirm={async () => {
          if (cancelling) {
            await run(() => act.mutateAsync({ id: cancelling.id, action: 'cancel' }));
          }
          setCancelling(null);
        }}
      />
      {opened ? (
        <CampaignDetail campaign={opened} url={url} onClose={() => url.set({ campaign: null })} />
      ) : null}
    </>
  );
}

function CampaignForm({
  campaign,
  open,
  onClose,
}: Readonly<{ campaign: Campaign | null; open: boolean; onClose: () => void }>) {
  const t = useTranslations('lending.sms.campaigns');
  const save = useSaveCampaign();
  return (
    <EntityFormDialog
      open={open}
      onOpenChange={(next) => (next ? undefined : onClose())}
      size="xl"
      title={campaign ? t('editTitle') : t('newTitle')}
      description={t('placeholders', { names: '{name} {lender} {platform}' })}
      schema={schema}
      defaults={defaultsOf(campaign)}
      successMessage={t('saved')}
      submitLabel={t('saveDraft')}
      onSubmit={(v) =>
        save.mutateAsync({
          ...draftOf(v),
          ...(campaign ? { id: campaign.id, version: campaign.version } : {}),
        })
      }
    >
      {() => <CampaignFields />}
    </EntityFormDialog>
  );
}

function CampaignFields() {
  const t = useTranslations('lending.sms.campaigns');
  const te = useTranslations('errors');
  const { can } = usePermissions();
  const scope = useMyScope();
  const form = useFormContext<Values>();
  const group = useWatch({ control: form.control, name: 'group' });
  const providerId = useWatch({ control: form.control, name: 'providerId' });
  const preview = useCampaignPreview();
  // Provider staff always write for their own provider.
  const choosesProvider = can(lp('providers', 'read')) && !scope.data?.providerId;

  return (
    <div className="space-y-4">
      <FormGrid columns={2}>
        <TextField<Values> name="name" label={t('name')} required maxLength={120} />
        <SelectField<Values>
          name="purpose"
          label={t('purpose')}
          description={t('purposeHelp')}
          required
          options={(['NOTICE', 'OFFER'] as const).map((p) => ({
            value: p,
            label: t(`purposes.${p}`),
          }))}
        />
        {choosesProvider ? <ProviderField /> : null}
        <SelectField<Values>
          name="group"
          label={t('to')}
          required
          options={GROUPS.map((g) => ({ value: g, label: t(`groups.${g}`, { days: 0 }) }))}
        />
        {WITH_PRODUCT.has(group) && can(lp('products', 'read')) ? (
          <ProductField providerId={providerId} />
        ) : null}
        {WITH_DAYS.has(group) ? (
          <TextField<Values>
            name="days"
            label={group === 'OVERDUE' ? t('daysLate') : t('daysDue')}
            inputMode="numeric"
            placeholder={group === 'OVERDUE' ? '1' : '7'}
          />
        ) : null}
        <TextField<Values> name="startOn" type="date" label={t('startOn')} required />
      </FormGrid>
      <TextareaField<Values> name="bodyEn" label={t('english')} required rows={3} maxLength={480} />
      <TextareaField<Values> name="bodyAm" label={t('amharic')} required rows={3} maxLength={480} />
      <div className="space-y-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={preview.isPending}
          onClick={async () => {
            if (!(await form.trigger())) return;
            try {
              await preview.mutateAsync(draftOf(form.getValues()));
            } catch (error) {
              toast.error(describeError(error, te).message);
            }
          }}
        >
          <Megaphone aria-hidden />
          {t('preview')}
        </Button>
        {preview.data?.data ? <PreviewResult preview={preview.data.data as Preview} /> : null}
      </div>
    </div>
  );
}

function ProviderField() {
  const t = useTranslations('lending.sms.campaigns');
  const providers = useProviders();
  return (
    <SelectField<Values>
      name="providerId"
      label={t('lender')}
      options={[
        { value: ANY, label: t('platform') },
        ...(providers.data ?? []).map((p) => ({ value: p.id, label: p.name })),
      ]}
    />
  );
}

function ProductField({ providerId }: Readonly<{ providerId: string }>) {
  const t = useTranslations('lending.sms.campaigns');
  const products = useProducts();
  return (
    <SelectField<Values>
      name="productId"
      label={t('product')}
      options={[
        { value: ANY, label: t('anyProduct') },
        ...(products.data ?? [])
          .filter((p) => providerId === ANY || p.providerId === providerId)
          .map((p) => ({ value: p.id, label: p.name })),
      ]}
    />
  );
}

function PreviewResult({ preview }: Readonly<{ preview: Preview }>) {
  const t = useTranslations('lending.sms.campaigns');
  return (
    <div className="space-y-2 rounded-control border border-border p-3 text-sm" role="status">
      <p className="font-semibold">
        {t('previewCount', { count: preview.recipients })}{' '}
        {preview.optedOut ? t('previewOptedOut', { count: preview.optedOut }) : null}
      </p>
      <p className="text-xs text-muted-foreground">
        {t('previewDays', { days: preview.days, limit: preview.dailyLimit })}{' '}
        {t('previewParts', { en: preview.english.parts, am: preview.amharic.parts })}
      </p>
      {preview.smsConfigured ? null : <Alert tone="warning">{t('notConfigured')}</Alert>}
      <ul className="space-y-1">
        {preview.sample.map((s, i) => (
          <li key={`${s.phone}-${i}`} className="text-xs">
            <span className="font-mono text-muted-foreground">{s.phone}</span> {s.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CampaignDetail({
  campaign,
  url,
  onClose,
}: Readonly<{ campaign: Campaign; url: UrlState; onClose: () => void }>) {
  const t = useTranslations('lending.sms.campaigns');
  const tc = useTranslations('common');
  const locale = useLocale();
  const status = url.get('person');
  const recipients = useCampaignRecipients(campaign.id, {
    status,
    page: url.page,
    pageSize: url.pageSize,
  });
  const columns: DataTableColumn<Recipient>[] = [
    {
      id: 'who',
      header: t('borrower'),
      hideable: false,
      cell: (r) => (
        <div>
          <Link
            href={`/admin/borrowers/${r.borrowerId}`}
            className="text-primary-text hover:underline"
          >
            {r.fullName ?? displayPhone(r.phoneNumber)}
          </Link>
          <p className="text-xs text-muted-foreground">{displayPhone(r.phoneNumber)}</p>
        </div>
      ),
    },
    {
      id: 'status',
      header: t('status'),
      cell: (r) => (
        <div>
          <Badge
            tone={r.status === 'SENT' ? 'success' : r.status === 'FAILED' ? 'danger' : 'neutral'}
          >
            {t(`people.${r.status}`)}
          </Badge>
          {r.error ? <p className="mt-1 text-xs text-muted-foreground">{r.error}</p> : null}
        </div>
      ),
    },
    {
      id: 'at',
      header: t('sentAt'),
      cell: (r) => (r.sentAt ? formatDateTime(r.sentAt, locale) : '—'),
    },
  ];
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        size="xl"
        title={campaign.name}
        description={`${campaign.providerName ?? t('platform')} · ${t(`purposes.${campaign.purpose}`)} · ${t(`groups.${campaign.audience.group}`, { days: campaign.audience.days ?? 0 })}`}
      >
        <div className="space-y-4">
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">{t('english')}</dt>
              <dd className="whitespace-pre-wrap">{campaign.bodyEn}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('amharic')}</dt>
              <dd className="whitespace-pre-wrap">{campaign.bodyAm}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('peopleBehind')}</dt>
              <dd>
                {campaign.approvedBy
                  ? t('by', { maker: campaign.createdBy, checker: campaign.approvedBy })
                  : campaign.createdBy}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('status')}</dt>
              <dd>
                <Badge tone={TONES[campaign.status]}>{t(`statuses.${campaign.status}`)}</Badge>
              </dd>
            </div>
          </dl>
          {campaign.status === 'DRAFT' ? (
            <p className="text-sm text-muted-foreground">{t('nobodyYet')}</p>
          ) : (
            <LendingTable
              tableId="lending-sms-campaign-recipients"
              caption={t('recipients')}
              query={recipients}
              url={url}
              columns={columns}
              getRowId={(r) => r.id}
              emptyTitle={t('noRecipients')}
              filters={
                <FilterSelect
                  label={t('status')}
                  value={status}
                  onChange={(person) => url.filter({ person })}
                  allLabel={tc('all')}
                  options={RECIPIENT_STATUSES.map((s) => ({
                    value: s,
                    label: `${t(`people.${s}`)} (${campaign.counts[s]})`,
                  }))}
                />
              }
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
