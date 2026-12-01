'use client';

import { ArrowLeft, Ban, FileDown, Undo2 } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { usePermissions } from '@/features/auth/components/permissions-provider';
import { DocumentActions } from '@/features/documents/components/document-actions';
import { useDownloadDocument } from '@/features/documents/hooks/use-documents';
import type { ApiSchemas } from '@/shared/api';
import { formatDate, formatDateTime } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { SubTable } from '@/shared/ui/data-table-detail';
import { Alert, PageSkeleton } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { minorToInput, useMoney } from '../../hooks/use-money';
import { useRequestPayoutReversal } from '../../hooks/use-origination';
import {
  useLoan,
  useRequestRefund,
  useRequestRepaymentReversal,
  useRequestWriteOff,
} from '../../hooks/use-servicing';
import { displayPhone } from '../../lib/format';
import { lp } from '../../permissions';
import { ActionDialog } from '../shared/action-dialog';
import { LendingStatus } from '../shared/lending-status';
import { Money } from '../shared/money';
import { QueryError } from '../shared/query-error';
import { DownloadButton } from '../shared/download-button';
import { Facts, FigureTiles, Section } from '../shared/section';
import { RecordRepaymentDialog } from './record-repayment-dialog';

type Detail = ApiSchemas['LendingLoanDetail'];
type Repayment = Detail['repayments'][number];
type Journal = Detail['journals'][number];

interface Terms {
  durationDays?: number;
  installmentCount?: number;
  serviceFee?: { type?: string; value?: string };
  interest?: { type?: string; value?: string; basis?: string; afterMaturity?: boolean };
  taxes?: Array<{ name?: string; ratePercent?: string }>;
}

/** The terms a loan was granted on, in one line (they never change after origination). */
function useTermsText() {
  const t = useTranslations('lending.loans.terms');
  return (raw: Record<string, unknown>): string => {
    const terms = raw as Terms;
    const fee = terms.serviceFee;
    const interest = terms.interest;
    let feeText = t('noFee');
    if (fee?.type === 'PERCENT') feeText = t('feePercent', { value: fee.value ?? '' });
    else if (fee?.type === 'FIXED') feeText = t('feeFixed', { value: fee.value ?? '' });
    let interestText = t('noInterest');
    if (interest?.type === 'PERCENT_DAILY') {
      interestText = t(interest.basis === 'COMPOUND' ? 'interestCompound' : 'interestSimple', {
        value: interest.value ?? '',
      });
      if (interest.afterMaturity) interestText += t('afterMaturity');
    } else if (interest?.type === 'FIXED_DAILY') {
      interestText = t('interestFixed', { value: interest.value ?? '' });
    }
    const taxes = terms.taxes?.length
      ? terms.taxes.map((x) => `${x.name} ${x.ratePercent}%`).join(', ')
      : t('noTax');
    return [
      t('duration', { days: terms.durationDays ?? 0 }),
      t('installments', { count: terms.installmentCount ?? 1 }),
      feeText,
      interestText,
      taxes,
    ].join(' · ');
  };
}

/**
 * One loan as of today: what is owed, the schedule, receipts, disbursement
 * attempts and (for accounting readers) its journals — with the money actions
 * a member may request. Every one of those waits for a checker.
 */
export function LoanDetailPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.loans');
  const tf = useTranslations('lending.fields');
  const locale = useLocale();
  const money = useMoney();
  const { can } = usePermissions();
  const termsText = useTermsText();
  const loan = useLoan(id);
  const reversePayout = useRequestPayoutReversal();
  const writeOff = useRequestWriteOff();
  const refund = useRequestRefund();
  const reverse = useRequestRepaymentReversal();

  if (loan.isPending) return <PageSkeleton />;
  if (loan.error || !loan.data)
    return <QueryError error={loan.error} onRetry={() => loan.refetch()} />;

  const { view, borrower, application, repayments, disbursements, journals } = loan.data;
  const c = view.currency;
  const active = view.status === 'ACTIVE';
  const owed = view.outstanding;
  // Booked although core banking did not confirm the payout: reconciled on the Disbursements page.
  const unconfirmed = disbursements.find((d) => d.status === 'UNCONFIRMED');
  // A returned payout is taken back only while nothing is repaid on the loan, and only one the bank confirmed.
  const payoutReversible =
    active &&
    view.credit === 0 &&
    !repayments.some((r) => r.status === 'POSTED') &&
    disbursements.some((d) => d.status === 'SUCCEEDED');

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <Link
              href="/admin/loans"
              aria-label={t('back')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
            <span className="font-mono">{view.loanNumber}</span>
            <LendingStatus status={view.status} />
          </span>
        }
        description={`${view.productName} · ${view.providerName} · ${t('asOf', { date: formatDate(view.asOf, locale) })}`}
        actions={
          <>
            {/* The loan statement as PDF: balance, schedule and repayments (backend "lending-loans"). */}
            <DocumentActions source="lending-loans" id={view.id} name={view.loanNumber} />
            {/* No repayment while the payout is reconciled (the server refuses it too). */}
            {active && !unconfirmed && can(lp('repayments', 'create')) ? (
              <RecordRepaymentDialog loanId={id} currency={c} owedToday={owed.total} />
            ) : null}
            {view.credit > 0 && can(lp('loans', 'update')) ? (
              <ActionDialog
                trigger={{ label: t('refund.action') }}
                title={t('refund.title')}
                description={t('refund.help', { amount: money(view.credit, c) })}
                needsApproval
                successMessage={t('refund.done')}
                fields={[
                  {
                    name: 'amount',
                    label: tf('amountIn', { currency: c }),
                    kind: 'amount',
                    required: true,
                    defaultValue: minorToInput(view.credit),
                  },
                  {
                    name: 'reference',
                    label: t('refund.reference'),
                    required: true,
                    minLength: 3,
                    maxLength: 60,
                  },
                ]}
                onSubmit={(v) =>
                  refund.mutateAsync({ id, amount: v.amount!, reference: v.reference! })
                }
              />
            ) : null}
            {payoutReversible && can(lp('disbursements', 'update')) ? (
              <ActionDialog
                trigger={{
                  label: t('reversePayout.action'),
                  icon: <Undo2 aria-hidden />,
                  tone: 'danger',
                }}
                title={t('reversePayout.title', { loan: view.loanNumber })}
                warning={t('reversePayout.help')}
                needsApproval
                submitLabel={t('reversePayout.submit')}
                successMessage={t('reversePayout.done')}
                fields={[
                  {
                    name: 'reference',
                    label: t('reversePayout.reference'),
                    required: true,
                    minLength: 3,
                    maxLength: 60,
                    placeholder: 'FT26330ABCDE',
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
                  reversePayout.mutateAsync({ id, reference: v.reference!, reason: v.reason! })
                }
              />
            ) : null}
            {active && can(lp('loans', 'update')) ? (
              <ActionDialog
                trigger={{ label: t('writeOff.action'), icon: <Ban aria-hidden />, tone: 'danger' }}
                title={t('writeOff.title')}
                warning={t('writeOff.help')}
                needsApproval
                submitLabel={t('writeOff.submit')}
                successMessage={t('writeOff.done')}
                fields={[
                  {
                    name: 'reason',
                    label: tf('reason'),
                    kind: 'textarea',
                    required: true,
                    minLength: 5,
                  },
                ]}
                onSubmit={(v) => writeOff.mutateAsync({ id, reason: v.reason! })}
              />
            ) : null}
          </>
        }
      />

      <div className="space-y-4">
        {unconfirmed ? (
          <Alert tone="warning" title={t('payoutUnconfirmed.title')}>
            {t('payoutUnconfirmed.help')}{' '}
            <Link
              href="/admin/disbursements?status=UNCONFIRMED"
              className="font-semibold text-primary-text underline-offset-2 hover:underline"
            >
              {t('payoutUnconfirmed.link')}
            </Link>
          </Alert>
        ) : null}
        <FigureTiles
          items={[
            { label: t('owed.total'), value: money(owed.total, c), strong: true },
            { label: tf('principal'), value: money(owed.principal) },
            { label: tf('interest'), value: money(owed.interest) },
            { label: tf('fees'), value: money(owed.fee) },
            {
              label: tf('penalties'),
              value: money(owed.penalty),
              tone: owed.penalty > 0 ? 'danger' : undefined,
            },
            { label: tf('tax'), value: money(owed.tax) },
          ]}
        />

        <div className="grid gap-4 lg:grid-cols-3">
          <Section title={t('sections.loan')} className="lg:col-span-2">
            <Facts
              items={[
                {
                  label: tf('borrower'),
                  value: (
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Link
                        href={`/admin/borrowers/${borrower.id}`}
                        className="text-primary-text hover:underline"
                      >
                        {borrower.fullName ?? displayPhone(borrower.phoneNumber)}
                      </Link>
                      {borrower.isNpl ? <Badge tone="danger">{t('npl')}</Badge> : null}
                    </span>
                  ),
                },
                {
                  label: tf('branch'),
                  value: <span className="font-mono">{borrower.branchCode ?? '—'}</span>,
                },
                { label: tf('principal'), value: <Money value={view.principal} currency={c} /> },
                {
                  label: t('paidToAccount'),
                  value: <span className="font-mono">{view.disbursementAccount}</span>,
                },
                { label: tf('disbursed'), value: formatDate(view.disbursementDate, locale) },
                { label: tf('maturity'), value: formatDate(view.maturityDate, locale) },
                {
                  label: tf('daysPastDue'),
                  value: (
                    <span
                      className={view.daysPastDue > 0 ? 'font-semibold text-danger' : undefined}
                    >
                      {view.daysPastDue}
                    </span>
                  ),
                },
                {
                  label: tf('application'),
                  value: (
                    <Link
                      href={`/admin/applications/${application.id}`}
                      className="font-mono text-primary-text hover:underline"
                    >
                      {application.applicationNo}
                    </Link>
                  ),
                },
                { label: t('accruedThrough'), value: formatDate(view.accruedThrough, locale) },
                { label: t('creditHeld'), value: <Money value={view.credit} currency={c} /> },
                {
                  label: t('dueNow'),
                  value: <Money value={view.amountDueNow} currency={c} />,
                  hidden: !active,
                },
              ]}
            />
            <p className="mt-4 rounded-control bg-surface-muted p-2 text-xs text-muted-foreground">
              <strong>{t('terms.label')}</strong> {termsText(view.terms)}
            </p>
          </Section>

          <Section title={t('sections.lifetime')}>
            <dl className="space-y-1.5 text-sm">
              {(
                [
                  ['interestCharged', view.lifetime.interestAccrued],
                  ['feesCharged', view.lifetime.feeCharged],
                  ['penaltiesCharged', view.lifetime.penaltyAccrued],
                  ['taxCharged', view.lifetime.taxAccrued],
                  ['principalRepaid', view.lifetime.principalPaid],
                  ['interestRepaid', view.lifetime.interestPaid],
                  ['feesRepaid', view.lifetime.feePaid],
                  ['penaltiesRepaid', view.lifetime.penaltyPaid],
                  ['taxRepaid', view.lifetime.taxPaid],
                  ['writtenOff', view.lifetime.writtenOff],
                ] as const
              ).map(([key, value]) => (
                <div key={key} className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{t(`lifetime.${key}`)}</dt>
                  <dd>
                    <Money value={value} muted />
                  </dd>
                </div>
              ))}
            </dl>
          </Section>
        </div>

        <Section title={t('sections.schedule')} flush>
          <SubTable
            caption={t('sections.schedule')}
            data={view.installments}
            getRowId={(i) => String(i.number)}
            emptyText={t('scheduleEmpty')}
            columns={[
              { id: 'n', header: '#', cell: (i) => i.number, width: 50 },
              { id: 'due', header: tf('dueDate'), cell: (i) => formatDate(i.dueDate, locale) },
              {
                id: 'pd',
                header: t('schedule.principalDue'),
                align: 'end',
                cell: (i) => <Money value={i.principalDue} />,
              },
              {
                id: 'pp',
                header: t('schedule.principalPaid'),
                align: 'end',
                cell: (i) => <Money value={i.principalPaid} muted />,
              },
              {
                id: 'pen',
                header: t('schedule.penalty'),
                align: 'end',
                cell: (i) => <Money value={i.penaltyAccrued} muted />,
              },
              {
                id: 'penp',
                header: t('schedule.penaltyPaid'),
                align: 'end',
                cell: (i) => <Money value={i.penaltyPaid} muted />,
              },
              { id: 'st', header: tf('status'), cell: (i) => <LendingStatus status={i.status} /> },
            ]}
          />
        </Section>

        <Section title={t('sections.repayments')} flush>
          <SubTable<Repayment>
            caption={t('sections.repayments')}
            data={repayments}
            getRowId={(r) => r.id}
            emptyText={t('repaymentsEmpty')}
            columns={[
              {
                id: 'receipt',
                header: tf('receipt'),
                cell: (r) => <span className="font-mono">{r.receiptNo}</span>,
              },
              { id: 'date', header: tf('valueDate'), cell: (r) => formatDate(r.valueDate, locale) },
              {
                id: 'channel',
                header: tf('channel'),
                cell: (r) => (
                  <div>
                    <p>
                      {r.paymentSource && t.has(`repay.sources.${r.paymentSource}`)
                        ? t(`repay.sources.${r.paymentSource}`)
                        : r.channel}
                    </p>
                    {r.externalReference ? (
                      <p className="text-xs text-muted-foreground">{r.externalReference}</p>
                    ) : null}
                    {r.note ? <p className="text-xs text-muted-foreground">{r.note}</p> : null}
                  </div>
                ),
              },
              {
                id: 'amount',
                header: tf('amount'),
                align: 'end',
                cell: (r) => <Money value={r.amount} strong />,
              },
              {
                id: 'principal',
                header: tf('principal'),
                align: 'end',
                cell: (r) => <Money value={r.principal} muted />,
              },
              {
                id: 'interest',
                header: tf('interest'),
                align: 'end',
                cell: (r) => <Money value={r.interest} muted />,
              },
              {
                id: 'fee',
                header: tf('fees'),
                align: 'end',
                cell: (r) => <Money value={r.fee} muted />,
              },
              {
                id: 'penalty',
                header: tf('penalties'),
                align: 'end',
                cell: (r) => <Money value={r.penalty} muted />,
              },
              {
                id: 'tax',
                header: tf('tax'),
                align: 'end',
                cell: (r) => <Money value={r.tax} muted />,
              },
              {
                id: 'status',
                header: tf('status'),
                cell: (r) => (
                  <div className="max-w-52">
                    <LendingStatus status={r.status} />
                    {r.excess > 0 ? (
                      <p className="text-xs text-muted-foreground">
                        {t('overpaid', { amount: money(r.excess) })}
                      </p>
                    ) : null}
                    {r.givenBack > 0 ? (
                      <p className="text-xs text-muted-foreground">
                        {t('givenBack', { amount: money(r.givenBack) })}
                      </p>
                    ) : null}
                    {r.reversalReason ? (
                      <p className="text-xs text-muted-foreground">{r.reversalReason}</p>
                    ) : null}
                  </div>
                ),
              },
              {
                id: 'actions',
                header: '',
                align: 'end',
                cell: (r) => (
                  <div className="flex justify-end gap-1">
                    <ReceiptPdf id={r.id} receiptNo={r.receiptNo} />
                    {r.evidence ? (
                      <DownloadButton
                        path={`/repayment-evidence/${r.evidence.id}`}
                        fallbackName={r.evidence.fileName}
                        variant="ghost"
                      >
                        <span className="sr-only">
                          {t('openReceipt', { name: r.evidence.fileName })}
                        </span>
                      </DownloadButton>
                    ) : null}
                    {r.status === 'POSTED' &&
                    view.status !== 'WRITTEN_OFF' &&
                    can(lp('repayments', 'update')) ? (
                      <ActionDialog
                        trigger={{
                          label: t('reverse.action'),
                          icon: <Undo2 aria-hidden />,
                          variant: 'ghost',
                          tone: 'danger',
                        }}
                        title={t('reverse.title', { receipt: r.receiptNo })}
                        warning={t('reverse.help')}
                        needsApproval
                        submitLabel={t('reverse.submit')}
                        successMessage={t('reverse.done')}
                        fields={[
                          {
                            name: 'reason',
                            label: tf('reason'),
                            kind: 'textarea',
                            required: true,
                            minLength: 5,
                          },
                        ]}
                        onSubmit={(v) => reverse.mutateAsync({ id: r.id, reason: v.reason! })}
                      />
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        </Section>

        <Section title={t('sections.disbursements')} flush>
          <SubTable
            caption={t('sections.disbursements')}
            data={disbursements}
            getRowId={(d) => d.id}
            emptyText={t('disbursementsEmpty')}
            columns={[
              { id: 'n', header: '#', cell: (d) => d.attemptNo, width: 50 },
              {
                id: 'at',
                header: tf('requested'),
                cell: (d) => formatDateTime(d.createdAt, locale),
              },
              {
                id: 'account',
                header: tf('account'),
                cell: (d) => <span className="font-mono">{d.creditAccount}</span>,
              },
              {
                id: 'amount',
                header: tf('amount'),
                align: 'end',
                cell: (d) => <Money value={d.amount} />,
              },
              {
                id: 'status',
                header: tf('status'),
                cell: (d) => <LendingStatus status={d.status} />,
              },
              {
                id: 'ref',
                header: t('cbsReference'),
                cell: (d) => <span className="font-mono text-xs">{d.cbsReference ?? '—'}</span>,
              },
              {
                id: 'detail',
                header: tf('detail'),
                className: 'max-w-64 text-xs text-muted-foreground',
                cell: (d) =>
                  d.errorMessage ??
                  d.resolutionNote ??
                  (d.httpStatus ? `HTTP ${d.httpStatus}` : '—'),
              },
            ]}
          />
        </Section>

        {can(lp('accounting', 'read')) ? (
          <Section title={t('sections.journals')} description={t('journalsHelp')}>
            {journals.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('journalsEmpty')}</p>
            ) : (
              <div className="space-y-2">
                {journals.map((j) => (
                  <JournalEntry key={j.id} journal={j} locale={locale} />
                ))}
              </div>
            )}
          </Section>
        ) : null}
      </div>
    </>
  );
}

/** One journal, collapsed to its header; opens to its debit and credit lines. */
/** A repayment's receipt as PDF (backend document source "lending-repayments"). */
function ReceiptPdf({ id, receiptNo }: Readonly<{ id: string; receiptNo: string }>) {
  const t = useTranslations('lending.loans');
  const download = useDownloadDocument();
  return (
    <Button
      variant="ghost"
      size="sm"
      loading={download.isPending}
      aria-label={t('receiptPdfFor', { receipt: receiptNo })}
      onClick={() => download.mutate({ source: 'lending-repayments', id })}
    >
      {download.isPending ? null : <FileDown aria-hidden />}
      {t('receiptPdf')}
    </Button>
  );
}

export function JournalEntry({ journal, locale }: Readonly<{ journal: Journal; locale: string }>) {
  const tf = useTranslations('lending.fields');
  return (
    <details className="rounded-control border border-border text-sm">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3 py-2">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-mono text-xs">{journal.journalNo}</span>
          <Badge tone="neutral">{journal.type}</Badge>
          <span className="truncate text-muted-foreground">{journal.description}</span>
        </span>
        <span className="flex items-center gap-3 text-xs text-muted-foreground">
          {formatDate(journal.businessDate, locale)}
          <Money value={journal.total} strong className="text-sm text-foreground" />
        </span>
      </summary>
      <div className="border-t border-border p-2">
        <SubTable
          data={journal.lines}
          getRowId={(line, index) => `${journal.id}-${index}`}
          columns={[
            {
              id: 'code',
              header: tf('code'),
              cell: (l) => <span className="font-mono text-xs">{l.code}</span>,
              width: 90,
            },
            {
              id: 'account',
              header: tf('account'),
              cell: (l) => (
                <div>
                  <p>{l.name}</p>
                  {l.memo ? <p className="text-xs text-muted-foreground">{l.memo}</p> : null}
                </div>
              ),
            },
            {
              id: 'debit',
              header: tf('debit'),
              align: 'end',
              cell: (l) => (l.debit ? <Money value={l.debit} /> : ''),
            },
            {
              id: 'credit',
              header: tf('credit'),
              align: 'end',
              cell: (l) => (l.credit ? <Money value={l.credit} /> : ''),
            },
          ]}
        />
      </div>
    </details>
  );
}
