'use client';

import { ArrowLeft, FileText, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import { formatDateTime } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import { SubTable } from '@/shared/ui/data-table-detail';
import { PageSkeleton } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { useProvider, usePublishTerms } from '../../hooks/use-catalogue';
import { useMoney } from '../../hooks/use-money';
import { lp } from '../../permissions';
import { ActionDialog } from '../shared/action-dialog';
import { LendingStatus } from '../shared/lending-status';
import { ProviderIcon } from '../shared/provider-icon';
import { QueryError } from '../shared/query-error';
import { Facts, FigureTiles, Section } from '../shared/section';
import { ProviderFormDialog } from './provider-form-dialog';

/** One provider: its fund, products and the terms borrowers accept. */
export function ProviderDetailPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.providers');
  const locale = useLocale();
  const money = useMoney();
  const { can } = usePermissions();
  const detail = useProvider(id);
  const publish = usePublishTerms();
  const [editing, setEditing] = useState(false);

  if (detail.isPending) return <PageSkeleton />;
  if (detail.error || !detail.data)
    return <QueryError error={detail.error} onRetry={() => detail.refetch()} />;
  const { provider, funds, products, terms } = detail.data;
  const canUpdate = can(lp('providers', 'update'));
  const active = terms.find((term) => term.isActive);

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin/providers"
              aria-label={t('back')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
            <ProviderIcon icon={provider.icon} color={provider.colorHex} />
            {provider.name}
            <LendingStatus status={provider.status} />
          </span>
        }
        description={provider.code}
        actions={
          canUpdate ? (
            <>
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil aria-hidden />
                {t('edit')}
              </Button>
              <ActionDialog
                trigger={{ label: t('terms.publish'), icon: <FileText aria-hidden /> }}
                title={t('terms.title')}
                description={t('terms.help')}
                size="lg"
                needsApproval
                successMessage={t('terms.done')}
                fields={[
                  {
                    name: 'content',
                    label: t('terms.content'),
                    kind: 'textarea',
                    required: true,
                    minLength: 20,
                    maxLength: 20_000,
                    defaultValue: active?.content ?? '',
                  },
                ]}
                onSubmit={(v) => publish.mutateAsync({ id, content: v.content! })}
              />
            </>
          ) : undefined
        }
      />
      <div className="space-y-4">
        {funds ? (
          <FigureTiles
            items={[
              { label: t('cash'), value: money(funds.cash), strong: true },
              { label: t('reserved'), value: money(funds.reserved) },
              {
                label: t('available'),
                value: money(funds.available),
                tone: funds.available > 0 ? 'success' : undefined,
              },
            ]}
          />
        ) : null}
        <Section title={t('sections.details')}>
          <Facts
            items={[
              {
                label: t('fields.fundingAccount'),
                value: <span className="font-mono">{provider.fundingAccountNo ?? '—'}</span>,
              },
              {
                label: t('fields.collectionAccount'),
                value: <span className="font-mono">{provider.collectionAccountNo ?? '—'}</span>,
              },
              {
                label: t('fields.nplThreshold'),
                value: t('days', { days: provider.nplThresholdDays }),
              },
              { label: t('fields.displayOrder'), value: provider.displayOrder },
              { label: t('updated'), value: formatDateTime(provider.updatedAt, locale) },
            ]}
          />
        </Section>
        <Section title={t('sections.products')} flush>
          <SubTable
            caption={t('sections.products')}
            data={products}
            getRowId={(p) => p.id}
            emptyText={t('noProducts')}
            columns={[
              {
                id: 'name',
                header: t('fields.name'),
                cell: (p) => (
                  <Link
                    href={`/admin/products/${p.id}`}
                    className="text-primary-text hover:underline"
                  >
                    {p.name}
                  </Link>
                ),
              },
              {
                id: 'code',
                header: t('fields.code'),
                cell: (p) => <span className="font-mono">{p.code}</span>,
              },
              {
                id: 'status',
                header: t('fields.status'),
                cell: (p) => <LendingStatus status={p.status} />,
              },
            ]}
          />
        </Section>
        <Section title={t('sections.terms')} description={t('terms.versionsHelp')}>
          {terms.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('terms.none')}</p>
          ) : (
            <div className="space-y-2">
              {terms.map((term) => (
                <details
                  key={term.id}
                  open={term.isActive}
                  className="rounded-control border border-border text-sm"
                >
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2">
                    <span className="font-semibold">
                      {t('terms.version', { version: term.version })}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      {formatDateTime(term.publishedAt, locale)}
                      {term.isActive ? <LendingStatus status="ACTIVE" /> : null}
                    </span>
                  </summary>
                  <p className="whitespace-pre-wrap border-t border-border p-3 text-muted-foreground">
                    {term.content}
                  </p>
                </details>
              ))}
            </div>
          )}
        </Section>
      </div>
      <ProviderFormDialog open={editing} onOpenChange={setEditing} provider={provider} />
    </>
  );
}
