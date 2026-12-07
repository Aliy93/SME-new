'use client';

import { ArrowLeft, Ban, CheckCircle2, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { SubTable } from '@/shared/ui/data-table-detail';
import { PageSkeleton } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import {
  useBorrower,
  useRequestPhoneChange,
  useSetBorrowerStatus,
} from '../../hooks/use-borrowers';
import { useLoans } from '../../hooks/use-servicing';
import { displayPhone } from '../../lib/format';
import { lp } from '../../permissions';
import { documentHref } from '../documents/document-link';
import { ActionDialog } from '../shared/action-dialog';
import { LendingStatus } from '../shared/lending-status';
import { Money } from '../shared/money';
import { QueryError } from '../shared/query-error';
import { Facts, Section } from '../shared/section';
import { BranchName, ChangeBranch } from './borrower-branch';
import { OffersChoice } from './offers-choice';

/**
 * One borrower: identity and phone history, verified accounts, loans,
 * applications, provisioned data and documents — with blocking and the
 * phone-number change (which needs a second person).
 */
export function BorrowerDetailPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.borrowers');
  const tf = useTranslations('lending.fields');
  const locale = useLocale();
  const { can } = usePermissions();
  const borrower = useBorrower(id);
  const loans = useLoans({ borrowerId: id, pageSize: 100 });
  const setStatus = useSetBorrowerStatus();
  const changePhone = useRequestPhoneChange();

  if (borrower.isPending) return <PageSkeleton />;
  if (borrower.error || !borrower.data) {
    return <QueryError error={borrower.error} onRetry={() => borrower.refetch()} />;
  }
  const b = borrower.data;
  const blocked = b.status === 'BLOCKED';
  const canUpdate = can(lp('borrowers', 'update'));

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin/borrowers"
              aria-label={t('back')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
            {b.fullName ?? displayPhone(b.phoneNumber)}
            <LendingStatus status={b.status} />
            {b.isNpl ? <Badge tone="danger">{t('npl')}</Badge> : null}
          </span>
        }
        description={displayPhone(b.phoneNumber)}
        actions={
          canUpdate ? (
            <>
              <ActionDialog
                trigger={{ label: t('phone.action'), icon: <Smartphone aria-hidden /> }}
                title={t('phone.title')}
                description={t('phone.help')}
                needsApproval
                successMessage={t('phone.done')}
                fields={[
                  {
                    name: 'newPhoneNumber',
                    label: t('phone.new'),
                    required: true,
                    placeholder: '0911223344',
                    maxLength: 20,
                  },
                  {
                    name: 'reason',
                    label: tf('reason'),
                    kind: 'textarea',
                    required: true,
                    minLength: 5,
                  },
                ]}
                onSubmit={(v) =>
                  changePhone.mutateAsync({
                    id,
                    newPhoneNumber: v.newPhoneNumber!,
                    reason: v.reason!,
                  })
                }
              />
              <OffersChoice borrowerId={b.id} />
              <ChangeBranch borrowerId={b.id} branch={b.branch} />
              {blocked ? (
                <ActionDialog
                  trigger={{ label: t('unblock.action'), icon: <CheckCircle2 aria-hidden /> }}
                  title={t('unblock.title')}
                  description={t('unblock.help')}
                  submitLabel={t('unblock.action')}
                  successMessage={t('unblock.done')}
                  fields={[{ name: 'reason', label: tf('reason'), kind: 'textarea' }]}
                  onSubmit={(v) =>
                    setStatus.mutateAsync({ id, status: 'ACTIVE', reason: v.reason })
                  }
                />
              ) : (
                <ActionDialog
                  trigger={{ label: t('block.action'), icon: <Ban aria-hidden />, tone: 'danger' }}
                  title={t('block.title')}
                  warning={t('block.help')}
                  submitLabel={t('block.action')}
                  successMessage={t('block.done')}
                  fields={[
                    {
                      name: 'reason',
                      label: tf('reason'),
                      kind: 'textarea',
                      required: true,
                      minLength: 5,
                    },
                  ]}
                  onSubmit={(v) =>
                    setStatus.mutateAsync({ id, status: 'BLOCKED', reason: v.reason })
                  }
                />
              )}
            </>
          ) : undefined
        }
      />

      <div className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-3">
          <Section title={t('sections.borrower')} className="lg:col-span-2">
            <Facts
              items={[
                { label: tf('phone'), value: displayPhone(b.phoneNumber) },
                {
                  label: t('otherNumbers'),
                  value:
                    b.phones
                      .filter((p) => p !== b.phoneNumber)
                      .map(displayPhone)
                      .join(', ') || '—',
                },
                { label: t('branch.label'), value: <BranchName branch={b.branch} /> },
                { label: t('firstSeen'), value: formatDateTime(b.firstSeenAt, locale) },
                { label: t('lastSeen'), value: formatDateTime(b.lastSeenAt, locale) },
                { label: t('nplSince'), value: formatDate(b.nplSince, locale), hidden: !b.isNpl },
              ]}
            />
          </Section>
          <Section title={t('sections.accounts')} flush>
            <SubTable
              caption={t('sections.accounts')}
              data={b.accounts}
              getRowId={(a) => a.accountNumber}
              emptyText={t('noAccounts')}
              columns={[
                {
                  id: 'account',
                  header: tf('account'),
                  cell: (a) => (
                    <div>
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-mono">{a.accountNumber}</span>
                        {a.chosen ? (
                          <Badge tone="success" dot>
                            {t('inUse')}
                          </Badge>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">{a.accountName ?? '—'}</p>
                      {a.chosen ? (
                        <p className="text-xs text-muted-foreground">
                          {a.chosenAt
                            ? t('chosenOn', { date: formatDateTime(a.chosenAt, locale) })
                            : t('onlyAccount')}
                        </p>
                      ) : null}
                    </div>
                  ),
                },
                {
                  id: 'verified',
                  header: t('verified'),
                  className: 'text-xs text-muted-foreground',
                  cell: (a) => `${a.source} · ${formatDate(a.verifiedAt, locale)}`,
                },
              ]}
            />
          </Section>
        </div>

        <Section title={t('sections.loans')} flush>
          <SubTable
            caption={t('sections.loans')}
            data={loans.data?.items ?? []}
            loading={loans.isPending}
            getRowId={(l) => l.id}
            emptyText={t('noLoans')}
            columns={[
              {
                id: 'loan',
                header: tf('loan'),
                cell: (l) => (
                  <Link
                    href={`/admin/loans/${l.id}`}
                    className="font-mono text-primary-text hover:underline"
                  >
                    {l.loanNumber}
                  </Link>
                ),
              },
              {
                id: 'product',
                header: tf('product'),
                cell: (l) => `${l.productName} · ${l.providerName}`,
              },
              {
                id: 'principal',
                header: tf('principal'),
                align: 'end',
                cell: (l) => <Money value={l.principal} />,
              },
              {
                id: 'outstanding',
                header: tf('outstanding'),
                align: 'end',
                cell: (l) => <Money value={l.outstanding} muted />,
              },
              { id: 'dpd', header: tf('daysPastDue'), align: 'end', cell: (l) => l.daysPastDue },
              {
                id: 'status',
                header: tf('status'),
                cell: (l) => <LendingStatus status={l.status} />,
              },
            ]}
          />
        </Section>

        <Section title={t('sections.applications')} flush>
          <SubTable
            caption={t('sections.applications')}
            data={b.applications}
            getRowId={(a) => a.id}
            emptyText={t('noApplications')}
            columns={[
              {
                id: 'no',
                header: tf('application'),
                cell: (a) => (
                  <Link
                    href={`/admin/applications/${a.id}`}
                    className="font-mono text-primary-text hover:underline"
                  >
                    {a.applicationNo}
                  </Link>
                ),
              },
              { id: 'product', header: tf('product'), cell: (a) => a.productName },
              {
                id: 'amount',
                header: tf('amount'),
                align: 'end',
                cell: (a) => <Money value={a.requestedAmount} />,
              },
              { id: 'date', header: tf('created'), cell: (a) => formatDate(a.createdAt, locale) },
              {
                id: 'status',
                header: tf('status'),
                cell: (a) => <LendingStatus status={a.status} />,
              },
            ]}
          />
        </Section>

        <Section title={t('sections.documents')} flush>
          <SubTable
            caption={t('sections.documents')}
            data={b.documents}
            getRowId={(d) => d.id}
            emptyText={t('noDocuments')}
            columns={[
              {
                id: 'type',
                header: tf('type'),
                cell: (d) => (
                  <Link
                    href={documentHref(d.id, `/admin/borrowers/${id}`)}
                    className="text-primary-text hover:underline"
                  >
                    {d.typeName} · v{d.version}
                  </Link>
                ),
              },
              { id: 'owner', header: tf('provider'), cell: (d) => d.providerName ?? t('bank') },
              {
                id: 'submitted',
                header: t('submitted'),
                cell: (d) => formatDate(d.submittedAt, locale),
              },
              { id: 'expires', header: t('expires'), cell: (d) => formatDate(d.expiresOn, locale) },
              {
                id: 'status',
                header: tf('status'),
                cell: (d) => <LendingStatus status={d.status} />,
              },
            ]}
          />
        </Section>

        {b.dataRows.length ? (
          <Section title={t('sections.data')} description={t('dataHelp')}>
            <div className="grid gap-3 md:grid-cols-2">
              {b.dataRows.map((row) => (
                <div
                  key={`${row.providerName}-${row.dataSet}`}
                  className="rounded-control border border-border p-3"
                >
                  <p className="text-sm font-semibold">{row.dataSet}</p>
                  <p className="mb-2 text-xs text-muted-foreground">
                    {row.providerName} · {formatDate(row.updatedAt, locale)}
                  </p>
                  <Facts
                    columns={2}
                    items={Object.entries(row.data).map(([label, value]) => ({
                      label,
                      value:
                        value === null || value === undefined || value === '' ? '—' : String(value),
                    }))}
                  />
                </div>
              ))}
            </div>
          </Section>
        ) : null}
      </div>
    </>
  );
}
