'use client';

import { ArrowLeft, Check, X } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { SubTable } from '@/shared/ui/data-table-detail';
import { Alert, PageSkeleton } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { minorToInput, useMoney } from '../../hooks/use-money';
import {
  useApplication,
  useApproveApplication,
  useRejectApplication,
} from '../../hooks/use-origination';
import { displayPhone } from '../../lib/format';
import { lp } from '../../permissions';
import { documentHref } from '../documents/document-link';
import { ActionDialog } from '../shared/action-dialog';
import { DownloadButton } from '../shared/download-button';
import { LendingStatus } from '../shared/lending-status';
import { Money } from '../shared/money';
import { QueryError } from '../shared/query-error';
import { Facts, Section } from '../shared/section';

/**
 * One application: what was asked, the borrower's documents as they stand,
 * and — while it waits — eligibility re-worked as of now, which is what an
 * approval is decided on. Approving creates the loan and sends the money.
 * One waiting for the borrower's documents moves on by itself once they are
 * approved; until then it can only be rejected.
 */
export function ApplicationDetailPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.applications');
  const tf = useTranslations('lending.fields');
  const locale = useLocale();
  const money = useMoney();
  const { can } = usePermissions();
  const application = useApplication(id);
  const approve = useApproveApplication();
  const reject = useRejectApplication();

  if (application.isPending) return <PageSkeleton />;
  if (application.error || !application.data) {
    return <QueryError error={application.error} onRetry={() => application.refetch()} />;
  }

  const a = application.data;
  const now = a.now;
  const open = a.status === 'SUBMITTED';
  const waiting = a.status === 'AWAITING_DOCUMENTS';
  const missing = a.checklist.filter((item) => !item.satisfied);
  // Once decided, the versions the decision relied on (the checklist is only kept while open).
  const relied = open || waiting ? [] : a.documentSnapshot;
  const canDecide = (open || waiting) && can(lp('applications', 'approve'));
  const approvable = !!now?.eligible && missing.length === 0;
  const suggested = now ? Math.min(a.requestedAmount, now.maxAmount) : a.requestedAmount;

  /** Why a waiting application whose documents are all approved has not moved on, or one under review cannot be approved. */
  const holdMessage = (hold: NonNullable<typeof a.hold>): string => {
    const provider = a.providerName;
    const amount = money(a.requestedAmount);
    switch (hold.code) {
      case 'NOT_ENOUGH_FUNDS':
        return hold.available === null
          ? t('hold.fundsHidden', { provider, amount })
          : t('hold.funds', { provider, amount, available: money(hold.available) });
      case 'PROVIDER_NOT_LENDING':
        return t('hold.notLending', { provider });
      case 'CLOSES':
        return t('hold.closes', { reason: hold.reason });
      case 'BANK_CHECKING':
        return t('hold.bankChecking');
      case 'BANK_UNAVAILABLE':
        return t('hold.bankUnavailable');
      case 'APPLICATIONS_PAUSED':
        return t('hold.paused');
      case 'DISBURSEMENTS_PAUSED':
        return t(open ? 'hold.disbursementsOffReview' : 'hold.disbursementsOff');
    }
  };

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin/applications"
              aria-label={t('back')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
            <span className="font-mono">{a.applicationNo}</span>
            <LendingStatus status={a.status} />
          </span>
        }
        description={`${a.productName} · ${a.providerName}`}
        actions={
          canDecide ? (
            <>
              {open && approvable ? (
                <ActionDialog
                  trigger={{
                    label: t('approve.action'),
                    icon: <Check aria-hidden />,
                    variant: 'primary',
                  }}
                  title={t('approve.title')}
                  description={t('approve.help', { amount: money(now.maxAmount) })}
                  submitLabel={t('approve.submit')}
                  successMessage={t('approve.done')}
                  fields={[
                    {
                      name: 'amount',
                      label: tf('amount'),
                      kind: 'amount',
                      required: true,
                      defaultValue: minorToInput(suggested),
                      help: t('approve.amountHelp', { amount: money(a.requestedAmount) }),
                    },
                    { name: 'note', label: t('reviewNote'), kind: 'textarea', maxLength: 1000 },
                  ]}
                  onSubmit={(v) => approve.mutateAsync({ id, amount: v.amount, note: v.note })}
                />
              ) : null}
              <ActionDialog
                trigger={{ label: t('reject.action'), icon: <X aria-hidden />, tone: 'danger' }}
                title={t('reject.title')}
                description={t('reject.help')}
                submitLabel={t('reject.action')}
                successMessage={t('reject.done')}
                fields={[
                  {
                    name: 'reason',
                    label: t('reject.reason'),
                    kind: 'textarea',
                    required: true,
                    minLength: 5,
                  },
                ]}
                onSubmit={(v) => reject.mutateAsync({ id, reason: v.reason! })}
              />
            </>
          ) : undefined
        }
      />

      <div className="space-y-4">
        {waiting ? (
          <Alert tone="info" title={t('waitingTitle')}>
            {t(a.requiresReview ? 'waitingReview' : 'waitingLoan', {
              date: formatDateTime(a.lapsesAt, locale),
            })}
          </Alert>
        ) : null}
        {waiting && a.hold ? (
          <Alert
            tone="warning"
            title={t(a.hold.code === 'CLOSES' ? 'hold.closesTitle' : 'hold.title')}
          >
            {holdMessage(a.hold)}
          </Alert>
        ) : null}
        {open && canDecide && !approvable ? (
          <Alert tone="warning" title={t('cannotApprove')}>
            {a.hold
              ? holdMessage(a.hold)
              : now?.eligible === false
                ? now.reason
                : t('documentsMissing', { names: missing.map((m) => m.name).join(', ') })}
          </Alert>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-3">
          <Section title={t('sections.request')} className="lg:col-span-2">
            <Facts
              items={[
                {
                  label: tf('borrower'),
                  value: (
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Link
                        href={`/admin/borrowers/${a.borrower.id}`}
                        className="text-primary-text hover:underline"
                      >
                        {a.borrower.fullName ?? displayPhone(a.borrower.phoneNumber)}
                      </Link>
                      {a.borrower.isNpl ? <Badge tone="danger">{t('npl')}</Badge> : null}
                      {a.borrower.status === 'BLOCKED' ? <LendingStatus status="BLOCKED" /> : null}
                    </span>
                  ),
                },
                { label: tf('phone'), value: displayPhone(a.borrower.phoneNumber) },
                { label: t('requested'), value: <Money value={a.requestedAmount} strong /> },
                { label: t('approved'), value: <Money value={a.approvedAmount} /> },
                { label: t('eligibleAtSubmission'), value: <Money value={a.eligibleAmount} /> },
                { label: t('scoreAtSubmission'), value: a.score ?? '—' },
                {
                  label: t('payTo'),
                  value: <span className="font-mono">{a.disbursementAccount}</span>,
                },
                { label: t('submitted'), value: formatDateTime(a.createdAt, locale) },
                {
                  label: t('lapsesAt'),
                  hidden: !a.lapsesAt,
                  value: formatDateTime(a.lapsesAt, locale),
                },
                {
                  label: tf('loan'),
                  hidden: !a.loanId,
                  value: (
                    <Link
                      href={`/admin/loans/${a.loanId}`}
                      className="text-primary-text hover:underline"
                    >
                      {t('openLoan')}
                    </Link>
                  ),
                },
                {
                  label: t('reviewedBy'),
                  hidden: !a.reviewedAt,
                  value: `${a.reviewedByName ?? '—'} · ${formatDateTime(a.reviewedAt, locale)}`,
                },
                {
                  label: a.status === 'LAPSED' ? t('closedReason') : t('reviewNote'),
                  hidden: !a.reviewNote,
                  value: a.reviewNote,
                },
              ]}
            />
          </Section>

          <Section
            title={t('sections.documents')}
            description={open || waiting ? t('documentsHelp') : t('documentsDecided')}
          >
            {a.checklist.length === 0 &&
            relied.length === 0 &&
            a.legacyDocuments.length === 0 &&
            a.answers.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('noDocuments')}</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {a.checklist.map((item) => {
                  const versionId = item.approved?.id ?? item.pendingId;
                  return (
                    <li key={item.typeId} className="rounded-control border border-border p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{item.name}</span>
                        <LendingStatus status={item.status} />
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {item.providerName ?? t('bank')}
                        {item.approved?.expiresOn
                          ? ` · ${t('validUntil', { date: formatDate(item.approved.expiresOn, locale) })}`
                          : ''}
                        {versionId ? (
                          <>
                            {' · '}
                            <Link
                              href={documentHref(versionId, `/admin/applications/${id}`)}
                              className="text-primary-text hover:underline"
                            >
                              {t('openDocument')}
                            </Link>
                          </>
                        ) : null}
                      </p>
                    </li>
                  );
                })}
                {relied.map((d) => (
                  <li key={d.documentId} className="rounded-control border border-border p-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">
                        {d.name} · {t('documentVersion', { version: d.version })}
                      </span>
                      <LendingStatus status="APPROVED" />
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {d.fileName ?? d.value ?? ''}
                      {d.expiresOn
                        ? ` · ${t('validUntil', { date: formatDate(d.expiresOn, locale) })}`
                        : ''}
                      {d.approvedBy
                        ? ` · ${t('approvedBy', { name: d.approvedBy, date: formatDate(d.approvedAt, locale) })}`
                        : ''}
                      {' · '}
                      <Link
                        href={documentHref(d.documentId, `/admin/applications/${id}`)}
                        className="text-primary-text hover:underline"
                      >
                        {t('openDocument')}
                      </Link>
                    </p>
                  </li>
                ))}
                {a.answers.map((answer) => (
                  <li key={answer.name} className="rounded-control border border-border p-2">
                    <p className="font-medium">{answer.name}</p>
                    <p className="text-xs text-muted-foreground">{answer.value}</p>
                  </li>
                ))}
                {a.legacyDocuments.map((file) => (
                  <li
                    key={file.id}
                    className="flex items-center justify-between gap-2 rounded-control border border-border p-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{file.name}</p>
                      <p className="truncate text-xs text-muted-foreground">{file.fileName}</p>
                    </div>
                    <DownloadButton
                      path={`/applications/documents/${file.id}/file`}
                      fallbackName={file.fileName}
                      variant="ghost"
                    >
                      {t('download')}
                    </DownloadButton>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>

        {now ? (
          <Section
            title={t('sections.eligibility')}
            actions={
              <span
                className={
                  now.eligible
                    ? 'text-sm font-semibold text-success'
                    : 'text-sm font-semibold text-danger'
                }
              >
                {now.eligible ? t('eligibleUpTo', { amount: money(now.maxAmount) }) : now.reason}
              </span>
            }
          >
            <div className="grid gap-4 md:grid-cols-2">
              <SubTable
                caption={t('sections.eligibility')}
                data={now.breakdown}
                getRowId={(b) => b.parameter}
                emptyText={t('notScored')}
                columns={[
                  { id: 'parameter', header: t('parameter'), cell: (b) => b.parameter },
                  {
                    id: 'rule',
                    header: t('matchedRule'),
                    className: 'text-xs text-muted-foreground',
                    cell: (b) => b.matchedRule ?? t('noRule'),
                  },
                  {
                    id: 'points',
                    header: t('points'),
                    align: 'end',
                    cell: (b) => (
                      <span className="tabular">
                        {b.points}/{b.weight}
                      </span>
                    ),
                  },
                ]}
                footer={
                  now.score === null ? undefined : (
                    <span className="font-semibold tabular">
                      {tf('total')}: {now.score}/{now.maxScore}
                    </span>
                  )
                }
              />
              <dl className="space-y-1.5 text-sm">
                {(
                  [
                    [t('limits.productMax'), <Money key="p" value={now.limits.productMax} />],
                    [
                      t('limits.tier'),
                      now.limits.tierMax === null ? (
                        t('notScored')
                      ) : (
                        <Money key="t" value={now.limits.tierMax} />
                      ),
                    ],
                    [
                      t('limits.cycle'),
                      now.limits.cyclePercent === null
                        ? '—'
                        : `${now.limits.cyclePercent}%${now.limits.cycleStage ? ` · ${now.limits.cycleStage}` : ''}`,
                    ],
                    // The limit first, then what is owed is taken off it: what is left is
                    // the most that can be approved today (the figure in the heading).
                    [t('limits.ceiling'), <Money key="c" value={now.limits.ceiling} />],
                    [
                      t('limits.owed'),
                      <Money key="o" value={now.limits.outstandingWithProvider} />,
                    ],
                    [t('limits.available'), <Money key="a" value={now.maxAmount} strong />],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="text-end">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </Section>
        ) : null}
      </div>
    </>
  );
}
