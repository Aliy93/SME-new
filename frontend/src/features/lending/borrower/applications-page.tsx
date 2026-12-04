'use client';

import { ChevronRight, Clock, FileText, FileWarning, Info, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
import { toast } from '@/shared/ui/toaster';
import { useMoney } from '../hooks/use-money';
import { useBorrowerDate } from './borrower-format';
import { BorrowerStatus } from './borrower-status';
import { DocumentList } from './document-list';
import { ActionBar, MiniHeader, MiniMain } from './mini/mini-shell';
import {
  btn,
  card,
  EmptyState,
  MiniQueryError,
  MiniSheet,
  Money,
  Notice,
  Row,
  Skeleton,
  statusTone,
  ToneIcon,
} from './mini/ui';
import {
  useBorrowerApplication,
  useBorrowerApplications,
  useCancelApplication,
} from './use-borrower-app';

/** The borrower's applications, newest first. */
export function BorrowerApplicationsPage() {
  const t = useTranslations('lending.app.applications');
  const date = useBorrowerDate();
  const list = useBorrowerApplications();
  const header = <MiniHeader title={t('title')} />;
  if (list.isPending) {
    return (
      <>
        {header}
        <MiniMain busy>
          <Skeleton className="h-20 rounded-3xl" />
          <Skeleton className="h-20 rounded-3xl" />
          <Skeleton className="h-20 rounded-3xl" />
        </MiniMain>
      </>
    );
  }
  if (list.error || !list.data) {
    return (
      <>
        {header}
        <MiniMain>
          <MiniQueryError error={list.error} onRetry={() => list.refetch()} />
        </MiniMain>
      </>
    );
  }
  return (
    <>
      {header}
      <MiniMain>
        {list.data.length === 0 ? (
          <EmptyState
            icon={<FileText />}
            title={t('none')}
            text={t('noneHelp')}
            action={
              <Link href="/home" className={cn(btn.primary, 'w-full')}>
                {t('seePlans')}
              </Link>
            }
          />
        ) : (
          <ul className="space-y-3">
            {list.data.map((a) => (
              <li key={a.id}>
                <Link
                  href={`/applications/${a.id}`}
                  className={cn(
                    card,
                    'mini-pressable flex items-center gap-3 p-4 focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none',
                  )}
                >
                  <ToneIcon tone={statusTone(a.status)}>
                    {a.status === 'SUBMITTED' || a.status === 'AWAITING_DOCUMENTS' ? (
                      <Clock />
                    ) : (
                      <FileText />
                    )}
                  </ToneIcon>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold text-stone-900">
                      {a.productName}
                    </span>
                    <span className="block truncate text-[13px] text-stone-500">
                      {a.providerName} · {date(a.createdAt)}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <Money
                      amount={a.requestedAmount}
                      className="text-[15px] font-bold text-stone-900"
                    />
                    <BorrowerStatus status={a.status} />
                  </span>
                  <ChevronRight
                    className="size-5 shrink-0 text-stone-400 rtl:rotate-180"
                    aria-hidden
                  />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </MiniMain>
    </>
  );
}

/**
 * One application, and withdrawing it while it waits for review or for
 * documents. While it waits for documents, they are listed here with the way
 * to send one again.
 */
export function BorrowerApplicationPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.app.applications');
  const td = useTranslations('lending.app.documents');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const date = useBorrowerDate();
  const money = useMoney();
  const router = useRouter();
  const application = useBorrowerApplication(id);
  const cancel = useCancelApplication();
  const [confirming, setConfirming] = useState(false);
  const header = (
    <MiniHeader
      back="/applications"
      title={t('detailTitle')}
      subtitle={application.data?.productName}
    />
  );
  if (application.isPending) {
    return (
      <>
        {header}
        <MiniMain busy>
          <Skeleton className="h-52 rounded-3xl" />
          <Skeleton className="h-20 rounded-3xl" />
        </MiniMain>
      </>
    );
  }
  if (application.error || !application.data) {
    return (
      <>
        {header}
        <MiniMain>
          <MiniQueryError error={application.error} onRetry={() => application.refetch()} />
        </MiniMain>
      </>
    );
  }
  const a = application.data;
  const inReview = a.status === 'SUBMITTED';
  const waitingDocuments = a.status === 'AWAITING_DOCUMENTS';
  const waiting = inReview || waitingDocuments;
  // A document turned back (or gone out of date) waits on the borrower, not on the bank.
  const needsBorrower = waitingDocuments && a.checklist.some((item) => !item.satisfied && !item.pending);
  return (
    <>
      {header}
      <MiniMain>
        <section className={cn(card, 'mini-rise p-5')} aria-labelledby="application-amount">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-[13px] font-semibold text-stone-500">
                {a.productName} · {a.providerName}
              </p>
              <p id="application-amount" className="mt-2 text-xs text-stone-500">
                {t('requested')}
              </p>
              <Money
                amount={a.requestedAmount}
                className="block text-[30px] leading-tight font-extrabold text-stone-900"
              />
            </div>
            <BorrowerStatus status={a.status} />
          </div>
          <dl className="mt-4 space-y-2 border-t border-stone-100 pt-3">
            {a.approvedAmount !== null ? (
              <Row label={t('approved')} value={money(a.approvedAmount)} />
            ) : null}
            <Row label={t('submitted')} value={date(a.createdAt)} />
            <Row
              label={t('number')}
              value={<span className="font-mono text-[13px]">{a.applicationNo}</span>}
            />
          </dl>
        </section>

        {inReview ? (
          <Notice tone="blue" icon={<Clock />}>
            {t('waiting')}
          </Notice>
        ) : null}
        {waitingDocuments ? (
          <>
            <Notice
              tone={needsBorrower ? 'amber' : 'blue'}
              icon={needsBorrower ? <FileWarning /> : <Clock />}
            >
              {needsBorrower ? t('documentNeeded') : t('waitingDocuments')}
              {a.lapsesAt ? ` ${t('lapses', { date: date(a.lapsesAt) })}` : ''}
            </Notice>
            {a.checklist.length ? (
              <section aria-labelledby="application-documents" className="space-y-2">
                <h2
                  id="application-documents"
                  className="px-1 text-[15px] font-semibold text-stone-900"
                >
                  {t('documents')}
                </h2>
                {a.reviewHours > 0 ? (
                  <p className="px-1 text-[13px] text-stone-500">
                    {td('reviewTime', { hours: a.reviewHours })}
                  </p>
                ) : null}
                <DocumentList items={a.checklist} />
              </section>
            ) : null}
          </>
        ) : null}
        {a.reviewNote ? (
          <Notice
            tone="amber"
            icon={<Info />}
            title={a.status === 'LAPSED' ? t('closedReason') : t('reason')}
          >
            {a.reviewNote}
          </Notice>
        ) : null}
        {a.documents.length ? (
          <p className="px-1 text-[13px] text-stone-500">
            {t(inReview ? 'documentsSent' : 'documentsUsed', {
              names: a.documents.map((d) => d.name).join(', '),
            })}
          </p>
        ) : null}
      </MiniMain>

      {a.loanId || waiting ? (
        <ActionBar spacer={a.loanId && waiting ? 'h-40' : 'h-28'}>
          <div className="grid gap-2">
            {a.loanId ? (
              <Link href={`/loans/${a.loanId}`} className={cn(btn.primary, 'w-full')}>
                {t('viewLoan')}
              </Link>
            ) : null}
            {waiting ? (
              <button
                type="button"
                className={cn(btn.danger, 'w-full')}
                onClick={() => setConfirming(true)}
              >
                {t('cancel')}
              </button>
            ) : null}
          </div>
        </ActionBar>
      ) : null}

      <MiniSheet
        open={confirming}
        onOpenChange={(open) => (cancel.isPending ? undefined : setConfirming(open))}
        title={t('cancelTitle')}
        description={t('cancelHelp')}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className={btn.outline}
              disabled={cancel.isPending}
              onClick={() => setConfirming(false)}
            >
              {tc('back')}
            </button>
            <button
              type="button"
              className={cn(btn.dark, 'bg-red-700 hover:bg-red-800')}
              disabled={cancel.isPending}
              onClick={async () => {
                try {
                  await cancel.mutateAsync(id);
                  toast.success(t('cancelled'));
                  router.push('/home');
                } catch (e) {
                  setConfirming(false);
                  toast.error(describeError(e, te).message);
                }
              }}
            >
              {cancel.isPending ? (
                <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
              ) : null}
              {t('cancel')}
            </button>
          </div>
        }
      />
    </>
  );
}
