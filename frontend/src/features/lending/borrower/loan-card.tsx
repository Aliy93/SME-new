'use client';

import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { ApiSchemas } from '@/shared/api';
import { formatDate } from '@/shared/lib/format';
import { Card } from '@/shared/ui/card';
import { LendingStatus } from '../components/shared/lending-status';
import { useMoney } from '../hooks/use-money';

type Loan = ApiSchemas['LendingBorrowerLoan'];

/** A loan as the borrower sees it: what is owed, what is due next, and how far behind. */
export function LoanCard({ loan }: Readonly<{ loan: Loan }>) {
  const t = useTranslations('lending.app.loans');
  const locale = useLocale();
  const money = useMoney();
  const next = loan.nextInstallment;
  return (
    <Link href={`/loans/${loan.id}`} className="block">
      <Card className="p-4 hover:bg-hover">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-semibold">{loan.productName}</p>
            <p className="font-mono text-xs text-muted-foreground">{loan.loanNumber}</p>
          </div>
          <LendingStatus status={loan.status} />
        </div>
        <div className="mt-3 flex items-end justify-between gap-2">
          <div>
            <p className="text-xs text-muted-foreground">{t('owed')}</p>
            <p className="text-xl font-bold tabular">
              {money(loan.outstanding.total, loan.currency)}
            </p>
          </div>
          <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
        </div>
        {loan.daysPastDue > 0 ? (
          <p className="mt-2 text-xs font-semibold text-danger">
            {t('overdue', { days: loan.daysPastDue })}
          </p>
        ) : next ? (
          <p className="mt-2 text-xs text-muted-foreground">
            {t('nextDue', { amount: money(next.amount), date: formatDate(next.dueDate, locale) })}
          </p>
        ) : null}
      </Card>
    </Link>
  );
}
