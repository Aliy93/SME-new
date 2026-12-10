'use client';

import {
  BellRing,
  CheckCircle2,
  MailX,
  MessageSquareOff,
  Pencil,
  TriangleAlert,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { z } from 'zod';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import { SettingsGroupForm } from '@/features/settings/components/settings-group-form';
import { useSettings } from '@/features/settings/hooks/use-settings';
import type { ApiSchemas } from '@/shared/api';
import { formatDateTime } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import type { DataTableColumn } from '@/shared/ui/data-table';
import { Alert } from '@/shared/ui/feedback';
import { TextField } from '@/shared/ui/form';
import { SwitchField, TextareaField } from '@/shared/ui/form-fields';
import { Tabs, TabsList, TabsTrigger } from '@/shared/ui/menu';
import { PageHeader } from '@/shared/ui/page-header';
import { StatStrip } from '@/shared/ui/stat-strip';
import {
  useSmsLogs,
  useSmsSummary,
  useSmsTemplates,
  useStaffEmailLogs,
  useStaffEmailSummary,
  useStaffEmailTemplates,
  useUpdateSmsTemplate,
  useUpdateStaffEmailTemplate,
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
type EmailTemplate = ApiSchemas['LendingStaffEmailTemplate'];
type EmailLog = ApiSchemas['LendingStaffEmailLog'];

const templateSchema = z.object({
  bodyEn: z.string().trim().min(5).max(640),
  bodyAm: z.string().trim().max(640),
  active: z.boolean(),
});
type TemplateValues = z.input<typeof templateSchema>;

const emailSchema = z.object({
  subject: z.string().trim().min(3).max(200),
  body: z.string().trim().min(5).max(2000),
  active: z.boolean(),
});
type EmailValues = z.input<typeof emailSchema>;

/**
 * The SMS borrowers are sent (what each says, in English and Amharic), the
 * e-mails staff are sent about work waiting for them, and what went out.
 */
export function NotificationsPage() {
  const t = useTranslations('lending.sms');
  const { can } = usePermissions();
  const url = useUrlState();
  const showTemplates = can(lp('notifications.templates', 'read'));
  const showLogs = can(lp('notifications.logs', 'read'));
  const tabs = [
    ...(showTemplates ? (['templates'] as const) : []),
    ...(showLogs ? (['log'] as const) : []),
    ...(can(lp('notifications.campaigns', 'read')) ? (['campaigns'] as const) : []),
    ...(showTemplates || showLogs ? (['email'] as const) : []),
  ];
  const tab = tabs.find((key) => key === url.get('tab')) ?? tabs[0] ?? 'log';
  const email = tab === 'email';
  const summary = useSmsSummary(can(lp('notifications', 'read')) && !email);

  return (
    <>
      <PageHeader icon={<BellRing />} title={t('title')} description={t('description')} />
      {email ? null : <SmsSummary summary={summary.data} />}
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
              view: null,
              q: null,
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
      {email ? <Email showTemplates={showTemplates} showLogs={showLogs} /> : null}
    </>
  );
}

/** Borrower SMS over the last 30 days, and why messages may not be going out. */
function SmsSummary({
  summary,
}: Readonly<{ summary: ApiSchemas['LendingNotificationSummary'] | undefined }>) {
  const t = useTranslations('lending.sms');
  const counts = summary?.counts;
  return (
    <>
      {summary && !summary.smsConfigured ? (
        <Alert tone="warning" className="mb-4">
          {t('notConfigured')}
        </Alert>
      ) : null}
      {summary && !summary.enabled ? (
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

// ── E-mails to staff ────────────────────────────────────────────────────────

/** E-mails to staff about work waiting for them: their wording, and what went out. */
function Email({
  showTemplates,
  showLogs,
}: Readonly<{ showTemplates: boolean; showLogs: boolean }>) {
  const t = useTranslations('lending.sms');
  const { can } = usePermissions();
  const url = useUrlState();
  const summary = useStaffEmailSummary(can(lp('notifications', 'read')));
  const views = [
    ...(showTemplates ? (['templates'] as const) : []),
    ...(showLogs ? (['log'] as const) : []),
  ];
  const view = views.find((key) => key === url.get('view')) ?? views[0] ?? 'log';
  const counts = summary.data?.counts;

  return (
    <>
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('email.help')}</p>
      {summary.data && !summary.data.emailConfigured ? (
        <Alert tone="warning" className="mb-4">
          {t('email.notConfigured')}
        </Alert>
      ) : null}
      {can('settings:read') ? <WebsiteAddress serverAddress={summary.data?.serverAddress} /> : null}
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
            icon: <MailX />,
          },
        ]}
      />
      {views.length > 1 ? (
        <Tabs
          value={view}
          onValueChange={(next) =>
            url.set({ view: next === views[0] ? null : next, page: null, status: null, q: null })
          }
        >
          <TabsList className="mb-4">
            {views.map((key) => (
              <TabsTrigger key={key} value={key}>
                {t(`email.${key}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      ) : null}
      {view === 'templates' ? <EmailTemplates /> : <EmailLogs />}
    </>
  );
}

const WEBSITE_ADDRESS = 'mail.websiteUrl';

/** An address only the server itself can open: a link to it fails for whoever gets the e-mail. */
function isThisComputer(address: string): boolean {
  const host = URL.canParse(address) ? new URL(address).hostname : '';
  return ['localhost', '[::1]', '0.0.0.0'].includes(host) || host.startsWith('127.');
}

/**
 * The address the links in e-mails open: the one set here (a setting, so a
 * change takes a second person's approval), else the server's own.
 */
function WebsiteAddress({ serverAddress }: Readonly<{ serverAddress: string | undefined }>) {
  const t = useTranslations('lending.sms');
  const settings = useSettings();
  // Kept as one list: the form starts over whenever it is given another.
  const definitions = useMemo(
    () => settings.data?.definitions.filter((d) => d.key === WEBSITE_ADDRESS) ?? [],
    [settings.data],
  );
  if (!settings.data || definitions.length === 0) return null;
  const values = settings.data.values as Record<string, string | number | boolean | null>;
  const address = String(values[WEBSITE_ADDRESS] || serverAddress || '');
  return (
    <section className="mb-4 space-y-3" aria-label={t('email.links')}>
      {isThisComputer(address) ? (
        <Alert tone="warning" title={t('email.linksLocalTitle', { address })}>
          {t('email.linksLocal')}
        </Alert>
      ) : address ? (
        <p className="text-sm text-muted-foreground">{t('email.linksOpen', { address })}</p>
      ) : null}
      <SettingsGroupForm group="mail" definitions={definitions} values={values} />
    </section>
  );
}

function EmailTemplates() {
  const t = useTranslations('lending.sms');
  const { can } = usePermissions();
  const templates = useStaffEmailTemplates();
  const update = useUpdateStaffEmailTemplate();
  const [editing, setEditing] = useState<EmailTemplate | null>(null);

  const columns: DataTableColumn<EmailTemplate>[] = [
    {
      id: 'name',
      header: t('email.message'),
      hideable: false,
      cell: (m) => (
        <div className="min-w-0">
          <p className="font-semibold">{m.name}</p>
          <p className="text-xs text-muted-foreground">{m.trigger}</p>
        </div>
      ),
    },
    {
      id: 'subject',
      header: t('email.subject'),
      className: 'max-w-sm text-xs',
      cell: (m) => m.subject,
    },
    {
      id: 'to',
      header: t('email.sentTo'),
      hideOnMobile: true,
      className: 'max-w-xs text-xs text-muted-foreground',
      cell: (m) => m.recipients,
    },
    {
      id: 'customised',
      header: t('email.wording'),
      hideOnMobile: true,
      cell: (m) =>
        m.subject !== m.defaultSubject || m.body !== m.defaultBody ? (
          <Badge tone="info">{t('email.customised')}</Badge>
        ) : (
          <Badge tone="neutral">{t('email.standard')}</Badge>
        ),
    },
    {
      id: 'active',
      header: t('email.active'),
      width: 110,
      cell: (m) => <LendingStatus status={m.active ? 'ACTIVE' : 'INACTIVE'} />,
    },
  ];

  return (
    <>
      <LendingTable
        caption={t('email.templates')}
        query={templates}
        columns={columns}
        getRowId={(m) => m.code}
        rowActions={(m) =>
          can(lp('notifications.templates', 'update')) ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('email.edit')}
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
            ? t('email.placeholders', {
                names: editing.placeholders.map((p) => `{${p}}`).join(' '),
              })
            : undefined
        }
        schema={emailSchema}
        successMessage={t('email.saved')}
        defaults={{
          subject: editing?.subject ?? '',
          body: editing?.body ?? '',
          active: editing?.active ?? true,
        }}
        onSubmit={(v) =>
          update.mutateAsync({
            code: editing!.code,
            subject: v.subject,
            body: v.body,
            active: v.active,
          })
        }
      >
        {() => (
          <>
            <TextField<EmailValues>
              name="subject"
              label={t('email.subject')}
              required
              autoComplete="off"
              description={
                editing ? t('email.standardText', { text: editing.defaultSubject }) : undefined
              }
            />
            <TextareaField<EmailValues>
              name="body"
              label={t('email.body')}
              required
              rows={8}
              description={t('email.bodyHelp')}
            />
            <SwitchField<EmailValues>
              name="active"
              label={t('email.active')}
              description={t('email.activeHelp')}
            />
          </>
        )}
      </EntityFormDialog>
    </>
  );
}

function EmailLogs() {
  const t = useTranslations('lending.sms');
  const tc = useTranslations('common');
  const locale = useLocale();
  const url = useUrlState();
  const statusLabel = useStatusLabel();
  const templates = useStaffEmailTemplates();
  const nameOf = (code: string) => templates.data?.find((m) => m.code === code)?.name ?? code;
  const defaults = { from: isoToday(-7), to: isoToday() };
  const range = rangeOf(url, defaults);
  const logs = useStaffEmailLogs({
    ...range,
    status: url.get('status'),
    recipient: url.get('q'),
    page: url.page,
    pageSize: url.pageSize,
  });

  const columns: DataTableColumn<EmailLog>[] = [
    {
      id: 'at',
      header: t('email.sentAt'),
      cell: (l) => <span className="text-xs">{formatDateTime(l.createdAt, locale)}</span>,
    },
    {
      id: 'to',
      header: t('email.recipient'),
      cell: (l) =>
        l.recipient ? (
          <div className="min-w-0">
            <p className="truncate font-medium">{l.recipientName ?? l.recipient}</p>
            {l.recipientName ? (
              <p className="truncate text-xs text-muted-foreground">{l.recipient}</p>
            ) : null}
          </div>
        ) : (
          <span className="text-muted-foreground">{t('email.nobody')}</span>
        ),
    },
    {
      id: 'template',
      header: t('email.message'),
      hideOnMobile: true,
      cell: (l) => nameOf(l.template),
    },
    {
      id: 'subject',
      header: t('email.subject'),
      className: 'max-w-md text-xs',
      cell: (l) => (
        <>
          <p className="font-medium">{l.subject}</p>
          {l.error ? <p className="text-danger">{l.error}</p> : null}
        </>
      ),
    },
    {
      id: 'status',
      header: t('email.status'),
      width: 110,
      cell: (l) => <LendingStatus status={l.status} />,
    },
  ];

  return (
    <LendingTable
      tableId="lending-staff-email-log"
      caption={t('email.log')}
      query={logs}
      url={url}
      columns={columns}
      getRowId={(l) => l.id}
      search={t('email.search')}
      emptyTitle={t('email.noLogs')}
      filters={
        <>
          <DateRangeFilter url={url} defaults={defaults} />
          <FilterSelect
            label={t('email.status')}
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
