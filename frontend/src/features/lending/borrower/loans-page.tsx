'use client';

import { useTranslations } from 'next-intl';
import { Card } from '@/shared/ui/card';
import { Skeleton } from '@/shared/ui/feedback';
import { QueryError } from '../components/shared/query-error';
import { LoanCard } from './loan-card';
import { useBorrowerLoans } from './use-borrower-app';

/** Every loan the borrower has had, open ones first. */
export function BorrowerLoansPage() {
  const t = useTranslations('lending.app.loans');
  const loans = useBorrowerLoans();
  if (loans.isPending)
    return (
      <div className="space-y-3" aria-busy>
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-32 w-full rounded-surface" />
        <Skeleton className="h-32 w-full rounded-surface" />
      </div>
    );
  if (loans.error || !loans.data)
    return <QueryError error={loans.error} onRetry={() => loans.refetch()} />;
  const open = loans.data.filter(
    (l) => l.status === 'ACTIVE' || l.status === 'PENDING_DISBURSEMENT',
  );
  const closed = loans.data.filter((l) => !open.includes(l));
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">{t('title')}</h1>
      {loans.data.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">{t('none')}</Card>
      ) : null}
      {open.map((loan) => (
        <LoanCard key={loan.id} loan={loan} />
      ))}
      {closed.length ? (
        <>
          <h2 className="pt-2 text-sm font-semibold text-muted-foreground">{t('closed')}</h2>
          {closed.map((loan) => (
            <LoanCard key={loan.id} loan={loan} />
          ))}
        </>
      ) : null}
    </div>
  );
}
