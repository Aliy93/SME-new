'use client';

import { BellRing, CheckCircle2, MessageSquareOff, Pencil, TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { z } from 'zod';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import type { ApiSchemas } from '@/shared/api';
import { formatDateTime } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Alert } from '@/shared/ui/feedback';
import { SwitchField, TextareaField } from '@/shared/ui/form-fields';
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/menu';
import { PageHeader } from '@/shared/ui/page-header';
import { StatStrip } from '@/shared/ui/stat-strip';
import {
  useSmsLogs,
  useSmsSummary,
  useSmsTemplates,
  useUpdateSmsTemplate,
} from '../../hooks/use-messaging';
import { useUrlState } from '../../hooks/use-url-state';
import { displayPhone, isoToday } from '../../lib/format';
import { lp } from '../../permissions';
import { DateRangeFilter, rangeOf } from '../shared/date-range-filter';
import { EntityFormDialog } from '../shared/entity-form-dialog';
import { FilterSelect } from '../shared/filter-select';
import { LendingStatus, useStatusLabel } from '../shared/lending-status';
import { LendingTable } from '../shared/lending-table';
import { Campaigns } from './campaigns';

type Template = ApiSchemas['LendingNotificationTemplate'];
type Log = ApiSchemas['LendingNotificationLog'];

const templateSchema = z.object({
  bodyEn: z.string().trim().min(5).max(640),
  bodyAm: z.string().trim().max(640),
  active: z.boolean(),
});
type TemplateValues = z.input<typeof templateSchema>;

/** The SMS borrowers are sent: what each says (English and Amharic), and what went out. */
export function NotificationsPage() {
  const t = useTranslations('lending.sms');
  const { can } = usePermissions();
  const url = useUrlState();
  const summary = useSmsSummary(can(lp('notifications', 'read')));
  const showTemplates = can(lp('notifications.templates', 'read'));
  const showLogs = can(lp('notifications.logs', 'read'));
  const tabs = [
    ...(showTemplates ? (['templates'] as const) : []),
    ...(showLogs ? (['log'] as const) : []),
    ...(can(lp('notifications.campaigns', 'read')) ? (['campaigns'] as const) : []),
  ];
  const tab = tabs.find((key) => key === url.get('tab')) ?? tabs[0] ?? 'log';
  const counts = summary.data?.counts;

  return (
    <>
      <PageHeader icon={<BellRing />} title={t('title')} description={t('description')} />
      {summary.data && !summary.data.smsConfigured ? (
        <Alert tone="warning" className="mb-4">
          {t('notConfigured')}
        </Alert>
      ) : null}
      {summary.data && !summary.data.enabled ? (
        <Alert tone="warning" className="mb-4">
          {t('disabled')}
        </Alert>
      ) : null}
      <StatStrip
        className="mb-4"
        items={[
          {
            id: 'sent',
            label: t('counts.sent'),
            value: counts?.SENT ?? '—',
            icon: <CheckCircle2 />,
            tone: 'success',
          },
          {
            id: 'failed',
            label: t('counts.failed'),
            value: counts?.FAILED ?? '—',
            icon: <TriangleAlert />,
            tone: counts?.FAILED ? 'danger' : undefined,
          },
          {
            id: 'skipped',
            label: t('counts.skipped'),
            value: counts?.SKIPPED ?? '—',
            icon: <MessageSquareOff />,
          },
        ]}
      />
      {tabs.length > 1 ? (
        <Tabs
          value={tab}
          onValueChange={(next) =>
            url.set({
              tab: next === tabs[0] ? null : next,
              page: null,
              status: null,
              campaign: null,
              person: null,
            })
          }
        >
          <TabsList className="mb-4">
            {tabs.map((key) => (
              <TabsTrigger key={key} value={key}>
                {t(`tabs.${key}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : null}
      {tab === 'templates' ? <Templates /> : null}
      {tab === 'log' ? <Logs /> : null}
      {tab === 'campaigns' ? <Campaigns /> : null}
    </>
  );
}

function Templates() {
  const t = useTranslations('lending.sms');
  const { can } = usePermissions();
  const templates = useSmsTemplates();
  const update = useUpdateSmsTemplate();
  const [editing, setEditing] = useState<Template | null>(null);

  const columns: DataTableColumn<Template>[] = [
    {
      id: 'name',
      header: t('message'),
      hideable: false,
      cell: (m) => (
        <div className="min-w-0">
          <p className="font-semibold">{m.name}</p>
          <p className="text-xs text-muted-foreground">{m.trigger}</p>
        </div>
      ),
    },
    { id: 'text', header: t('english'), className: 'max-w-md text-xs', cell: (m) => m.bodyEn },
    {
      id: 'customised',
      header: t('wording'),
      hideOnMobile: true,
      cell: (m) =>
        m.bodyEn !== m.defaultEn || m.bodyAm !== m.defaultAm ? (
          <Badge tone="info">{t('customised')}</Badge>
        ) : (
          <Badge tone="neutral">{t('standard')}</Badge>
        ),
    },
    {
      id: 'active',
      header: t('active'),
      width: 110,
      cell: (m) => <LendingStatus status={m.active ? 'ACTIVE' : 'INACTIVE'} />,
    },
  ];

  return (
    <>
      <LendingTable
        caption={t('tabs.templates')}
        query={templates}
        columns={columns}
        getRowId={(m) => m.code}
        rowActions={(m) =>
          can(lp('notifications.templates', 'update')) ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('edit')}
              onClick={() => setEditing(m)}
            >
              <Pencil aria-hidden />
            </Button>
          ) : null
        }
      />
      <EntityFormDialog
        open={!!editing}
        onOpenChange={(open) => !open && setEditing(null)}
        title={editing?.name ?? ''}
        description={
          editing
            ? t('placeholders', { names: editing.placeholders.map((p) => `{${p}}`).join(' ') })
            : undefined
        }
        schema={templateSchema}
        successMessage={t('saved')}
        defaults={{
          bodyEn: editing?.bodyEn ?? '',
          bodyAm: editing?.bodyAm ?? '',
          active: editing?.active ?? true,
        }}
        onSubmit={(v) =>
          update.mutateAsync({
            code: editing!.code,
            bodyEn: v.bodyEn,
            bodyAm: v.bodyAm || null,
            active: v.active,
          })
        }
      >
        {() => (
          <>
            <TextareaField<TemplateValues>
              name="bodyEn"
              label={t('english')}
              required
              rows={4}
              description={editing ? t('standardText', { text: editing.defaultEn }) : undefined}
            />
            <TextareaField<TemplateValues>
              name="bodyAm"
              label={t('amharic')}
              rows={4}
              description={editing ? t('standardText', { text: editing.defaultAm }) : undefined}
            />
            <SwitchField<TemplateValues>
              name="active"
              label={t('active')}
              description={t('activeHelp')}
            />
          </>
        )}
      </EntityFormDialog>
    </>
  );
}

function Logs() {
  const t = useTranslations('lending.sms');
  const tc = useTranslations('common');
  const locale = useLocale();
  const url = useUrlState();
  const statusLabel = useStatusLabel();
  const defaults = { from: isoToday(-7), to: isoToday() };
  const range = rangeOf(url, defaults);
  const logs = useSmsLogs({
    ...range,
    status: url.get('status'),
    phone: url.get('q'),
    page: url.page,
    pageSize: url.pageSize,
  });

  const columns: DataTableColumn<Log>[] = [
    {
      id: 'at',
      header: t('sentAt'),
      cell: (l) => <span className="text-xs">{formatDateTime(l.createdAt, locale)}</span>,
    },
    { id: 'to', header: t('recipient'), cell: (l) => displayPhone(l.recipient) },
    { id: 'template', header: t('message'), hideOnMobile: true, cell: (l) => l.template },
    {
      id: 'body',
      header: t('text'),
      className: 'max-w-md text-xs',
      cell: (l) => (
        <>
          <p>{l.body}</p>
          {l.error ? <p className="text-danger">{l.error}</p> : null}
        </>
      ),
    },
    {
      id: 'status',
      header: t('status'),
      width: 110,
      cell: (l) => <LendingStatus status={l.status} />,
    },
  ];

  return (
    <LendingTable
      tableId="lending-sms-log"
      caption={t('tabs.log')}
      query={logs}
      url={url}
      columns={columns}
      getRowId={(l) => l.id}
      search={t('searchPhone')}
      emptyTitle={t('noLogs')}
      filters={
        <>
          <DateRangeFilter url={url} defaults={defaults} />
          <FilterSelect
            label={t('status')}
            value={url.get('status')}
            onChange={(status) => url.filter({ status })}
            allLabel={tc('all')}
            options={['SENT', 'FAILED', 'SKIPPED'].map((s) => ({
              value: s,
              label: statusLabel(s),
            }))}
          />
        </>
      }
    />
  );
}
