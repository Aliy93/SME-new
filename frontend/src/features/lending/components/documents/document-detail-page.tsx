'use client';

import { ArrowLeft, Check, X } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { SubTable } from '@/shared/ui/data-table-detail';
import { Alert, PageSkeleton } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { useBorrowerDocument, useDecideBorrowerDocument } from '../../hooks/use-borrowers';
import { lp } from '../../permissions';
import { ActionDialog } from '../shared/action-dialog';
import { DownloadButton } from '../shared/download-button';
import { documentHref, documentOrigin } from './document-link';
import { DocumentPreview } from './document-preview';
import { LendingStatus } from '../shared/lending-status';
import { QueryError } from '../shared/query-error';
import { Facts, Section } from '../shared/section';

const KB = 1024;
const size = (bytes: number | null) =>
  bytes === null
    ? '—'
    : bytes >= KB * KB
      ? `${(bytes / KB / KB).toFixed(1)} MB`
      : `${Math.ceil(bytes / KB)} KB`;

/**
 * One borrower document: the version under review (a photo shown in the page),
 * its history, and any other borrower who sent the very same file (a warning
 * sign, found by the file's fingerprint, which is kept but not shown). The
 * reviewer approves — giving the expiry date when the type has one — or
 * rejects with a reason the borrower is sent. Opened from an application or a
 * borrower, the back arrow returns there.
 */
export function DocumentDetailPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.documents');
  const tf = useTranslations('lending.fields');
  const locale = useLocale();
  const { can } = usePermissions();
  const origin = documentOrigin(useSearchParams().get('from'));
  const detail = useBorrowerDocument(id);
  const decide = useDecideBorrowerDocument();

  if (detail.isPending) return <PageSkeleton />;
  if (detail.error || !detail.data)
    return <QueryError error={detail.error} onRetry={() => detail.refetch()} />;

  const { document: doc, type, history, duplicates, duplicatesElsewhere, scopeNote } = detail.data;
  const pending = doc.status === 'PENDING';
  const canDecide = pending && !scopeNote && can(lp('documents', 'approve'));

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <Link
              href={origin?.href ?? '/admin/documents'}
              aria-label={t(origin?.label ?? 'back')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
            {type?.name ?? t('document')} · v{doc.version}
            <LendingStatus status={doc.status} />
          </span>
        }
        description={type ? `${type.providerName ?? t('bank')} · ${type.description}` : undefined}
        actions={
          canDecide ? (
            <>
              <ActionDialog
                trigger={{
                  label: t('approve.action'),
                  icon: <Check aria-hidden />,
                  variant: 'primary',
                }}
                title={t('approve.title')}
                description={t('approve.help')}
                submitLabel={t('approve.action')}
                successMessage={t('approve.done')}
                fields={[
                  ...(type?.requiresExpiry
                    ? [
                        {
                          name: 'expiresOn',
                          label: t('expires'),
                          kind: 'date' as const,
                          required: true,
                          defaultValue: doc.expiresOn ?? '',
                          help: t('approve.expiryHelp'),
                        },
                      ]
                    : []),
                  { name: 'note', label: tf('note'), kind: 'textarea' as const, maxLength: 1000 },
                ]}
                onSubmit={(v) =>
                  decide.mutateAsync({
                    id,
                    decision: 'APPROVE',
                    note: v.note,
                    expiresOn: v.expiresOn,
                  })
                }
              />
              <ActionDialog
                trigger={{ label: t('reject.action'), icon: <X aria-hidden />, tone: 'danger' }}
                title={t('reject.title')}
                description={t('reject.help')}
                submitLabel={t('reject.action')}
                successMessage={t('reject.done')}
                fields={[
                  {
                    name: 'note',
                    label: t('reject.reason'),
                    kind: 'textarea',
                    required: true,
                    minLength: 5,
                  },
                ]}
                onSubmit={(v) => decide.mutateAsync({ id, decision: 'REJECT', note: v.note })}
              />
            </>
          ) : undefined
        }
      />

      <div className="space-y-4">
        {scopeNote ? <Alert tone="info">{scopeNote}</Alert> : null}
        {duplicates.length || duplicatesElsewhere ? (
          <Alert tone="warning" title={t('duplicates')}>
            <ul className="mt-1 space-y-0.5">
              {duplicatesElsewhere ? (
                <li>{t('duplicatesElsewhere', { count: duplicatesElsewhere })}</li>
              ) : null}
              {duplicates.map((d) => (
                <li key={d.id}>
                  <Link href={`/admin/documents/${d.id}`} className="underline">
                    {d.borrower.fullName ?? d.borrower.phoneNumber}
                  </Link>{' '}
                  · {d.typeName}
                </li>
              ))}
            </ul>
          </Alert>
        ) : null}

        <Section
          title={t('sections.version')}
          actions={
            doc.fileName ? (
              <DownloadButton path={`/documents/${doc.id}/file`} fallbackName={doc.fileName}>
                {t('download')}
              </DownloadButton>
            ) : undefined
          }
        >
          <Facts
            items={[
              {
                label: tf('borrower'),
                value: (
                  <Link
                    href={`/admin/borrowers/${doc.borrowerId}`}
                    className="text-primary-text hover:underline"
                  >
                    {t('openBorrower')}
                  </Link>
                ),
              },
              { label: t('value'), value: doc.value, hidden: !doc.value },
              {
                label: t('file'),
                value: `${doc.fileName} · ${size(doc.sizeBytes)}`,
                hidden: !doc.fileName,
              },
              { label: t('submitted'), value: formatDateTime(doc.submittedAt, locale) },
              {
                label: t('expires'),
                value: formatDate(doc.expiresOn, locale),
                hidden: !doc.expiresOn,
              },
              {
                label: t('reviewedBy'),
                value: `${doc.reviewedByName ?? '—'} · ${formatDateTime(doc.reviewedAt, locale)}`,
                hidden: !doc.reviewedAt,
              },
              { label: tf('note'), value: doc.reviewNote, hidden: !doc.reviewNote },
            ]}
          />
        </Section>

        {doc.fileName ? (
          <Section title={t('sections.preview')}>
            <DocumentPreview documentId={doc.id} mimeType={doc.mimeType} fileName={doc.fileName} />
          </Section>
        ) : null}

        <Section title={t('sections.history')} flush>
          <SubTable
            caption={t('sections.history')}
            data={history}
            getRowId={(h) => h.id}
            columns={[
              {
                id: 'version',
                header: t('version'),
                cell: (h) =>
                  h.id === doc.id ? (
                    <span className="font-semibold">v{h.version}</span>
                  ) : (
                    <Link
                      href={documentHref(h.id, origin?.href)}
                      className="text-primary-text hover:underline"
                    >
                      v{h.version}
                    </Link>
                  ),
              },
              {
                id: 'submitted',
                header: t('submitted'),
                cell: (h) => formatDate(h.submittedAt, locale),
              },
              { id: 'what', header: t('value'), cell: (h) => h.value ?? h.fileName ?? '—' },
              {
                id: 'note',
                header: tf('note'),
                className: 'text-xs text-muted-foreground',
                cell: (h) => h.reviewNote ?? '',
              },
              {
                id: 'status',
                header: tf('status'),
                cell: (h) => <LendingStatus status={h.status} />,
              },
            ]}
          />
        </Section>
      </div>
    </>
  );
}
