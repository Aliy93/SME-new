'use client';

import { ArrowLeft, ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { describeError } from '@/shared/errors/error-messages';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Alert, Skeleton } from '@/shared/ui/feedback';
import { ConfirmDialog } from '@/shared/ui/overlay';
import { toast } from '@/shared/ui/toaster';
import { QueryError } from '../components/shared/query-error';
import { useMoney } from '../hooks/use-money';
import { useBorrowerDate } from './borrower-format';
import { BorrowerStatus } from './borrower-status';
import {
  useBorrowerApplication,
  useBorrowerApplications,
  useCancelApplication,
} from './use-borrower-app';

/** The borrower's applications, newest first. */
export function BorrowerApplicationsPage() {
  const t = useTranslations('lending.app.applications');
  const date = useBorrowerDate();
  const money = useMoney();
  const list = useBorrowerApplications();
  if (list.isPending)
    return (
      <div className="space-y-3" aria-busy>
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-16 w-full rounded-surface" />
        <Skeleton className="h-16 w-full rounded-surface" />
      </div>
    );
  if (list.error || !list.data)
    return <QueryError error={list.error} onRetry={() => list.refetch()} />;
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-bold">{t('title')}</h1>
      {list.data.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">{t('none')}</Card>
      ) : null}
      {list.data.map((a) => (
        <Link key={a.id} href={`/applications/${a.id}`} className="block">
          <Card className="flex items-center justify-between gap-2 p-4 hover:bg-hover">
            <div className="min-w-0">
              <p className="truncate font-semibold">{a.productName}</p>
              <p className="text-xs text-muted-foreground">
                {money(a.requestedAmount)} · {date(a.createdAt)}
              </p>
            </div>
            <span className="flex items-center gap-2">
              <BorrowerStatus status={a.status} />
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
            </span>
          </Card>
        </Link>
      ))}
    </div>
  );
}

/** One application, and withdrawing it while it waits for review. */
export function BorrowerApplicationPage({ id }: Readonly<{ id: string }>) {
  const t = useTranslations('lending.app.applications');
  const tc = useTranslations('common');
  const te = useTranslations('errors');
  const date = useBorrowerDate();
  const money = useMoney();
  const router = useRouter();
  const application = useBorrowerApplication(id);
  const cancel = useCancelApplication();
  const [confirming, setConfirming] = useState(false);
  if (application.isPending) return <Skeleton className="h-48 w-full rounded-surface" />;
  if (application.error || !application.data) {
    return <QueryError error={application.error} onRetry={() => application.refetch()} />;
  }
  const a = application.data;
  return (
    <div className="space-y-4">
      <Link
        href="/applications"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden /> {t('back')}
      </Link>
      <Card className="space-y-2 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="font-semibold">{a.productName}</p>
            <p className="text-xs text-muted-foreground">
              {a.providerName} · <span className="font-mono">{a.applicationNo}</span>
            </p>
          </div>
          <BorrowerStatus status={a.status} />
        </div>
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{t('requested')}</dt>
            <dd className="tabular">{money(a.requestedAmount)}</dd>
          </div>
          {a.approvedAmount !== null ? (
            <div className="flex justify-between">
              <dt className="text-muted-foreground">{t('approved')}</dt>
              <dd className="tabular">{money(a.approvedAmount)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{t('submitted')}</dt>
            <dd>{date(a.createdAt)}</dd>
          </div>
        </dl>
        {a.status === 'SUBMITTED' ? <Alert tone="info">{t('waiting')}</Alert> : null}
        {a.reviewNote ? (
          <Alert tone="warning" title={t('reason')}>
            {a.reviewNote}
          </Alert>
        ) : null}
        {a.documents.length ? (
          <p className="text-xs text-muted-foreground">
            {t('documentsUsed', {
              names: a.documents.map((d) => d.name).join(', '),
            })}
          </p>
        ) : null}
      </Card>
      {a.loanId ? (
        <Button asChild className="w-full">
          <Link href={`/loans/${a.loanId}`}>{t('viewLoan')}</Link>
        </Button>
      ) : null}
      {a.status === 'SUBMITTED' ? (
        <Button variant="outline" className="w-full" onClick={() => setConfirming(true)}>
          {t('cancel')}
        </Button>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('cancelTitle')}
        description={t('cancelHelp')}
        confirmLabel={t('cancel')}
        cancelLabel={tc('back')}
        tone="danger"
        loading={cancel.isPending}
        onConfirm={async () => {
          try {
            await cancel.mutateAsync(id);
            toast.success(t('cancelled'));
            router.push('/home');
          } catch (e) {
            toast.error(describeError(e, te).message);
          }
        }}
      />
    </div>
  );
}
