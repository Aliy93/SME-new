'use client';

import { AlarmClock, Banknote, HandCoins, ShieldAlert, Wallet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { StatStrip } from '@/shared/ui/stat-strip';
import { useMoney } from '../../hooks/use-money';
import { useReportSummary } from '../../hooks/use-reports';
import { percentOf } from '../../lib/format';
import type { ReportScope } from './report-shared';

/**
 * The figures above every report: what was lent and received in the period,
 * and what is outstanding, overdue and non-performing today, for the
 * providers and branches in view. The overview shows them in full.
 */
export function ReportSummary({ scope }: Readonly<{ scope: ReportScope }>) {
  const t = useTranslations('lending.reports.summary');
  const money = useMoney();
  const summary = useReportSummary({ ...scope });
  const s = summary.data;
  const dash = '—';
  if (summary.error && !s) return null;
  return (
    <StatStrip
      className={summary.isFetching ? 'mb-4 opacity-70 transition-opacity' : 'mb-4'}
      items={[
        {
          id: 'disbursed',
          label: t('disbursed'),
          value: s ? money(s.disbursed.amount) : dash,
          icon: <Banknote />,
          tone: 'info',
          hint: s ? t('loans', { count: s.disbursed.loans }) : undefined,
        },
        {
          id: 'collected',
          label: t('collected'),
          value: s ? money(s.collected.amount) : dash,
          icon: <HandCoins />,
          tone: 'success',
          hint: s ? t('receipts', { count: s.collected.receipts }) : undefined,
        },
        {
          id: 'outstanding',
          label: t('outstanding'),
          value: s ? money(s.book.outstanding.amount) : dash,
          icon: <Wallet />,
          hint: s ? t('loans', { count: s.book.outstanding.loans }) : undefined,
        },
        {
          id: 'overdue',
          label: t('overdue'),
          value: s ? money(s.book.overdue.amount) : dash,
          icon: <AlarmClock />,
          tone: 'warning',
          hint: s
            ? t('overdueHint', {
                count: s.book.overdue.loans,
                par: percentOf(s.book.overdue.principal, s.book.outstanding.principal),
              })
            : undefined,
        },
        {
          id: 'npl',
          label: t('npl'),
          value: s ? money(s.book.npl.principal) : dash,
          icon: <ShieldAlert />,
          tone: s && s.book.npl.loans > 0 ? 'danger' : 'neutral',
          hint: s
            ? t('nplHint', {
                count: s.book.npl.loans,
                ratio: percentOf(s.book.npl.principal, s.book.outstanding.principal, 2),
              })
            : undefined,
        },
      ]}
    />
  );
}
