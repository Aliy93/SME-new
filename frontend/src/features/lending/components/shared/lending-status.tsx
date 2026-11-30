'use client';

import { useTranslations } from 'next-intl';
import { StatusBadge, type BadgeTone } from '@/shared/ui/badge';
import { humanize } from '../../lib/format';

/** One colour language for every lending status, whatever record it belongs to. */
export const LENDING_TONES: Record<string, BadgeTone> = {
  ACTIVE: 'success',
  APPROVED: 'success',
  DISBURSED: 'success',
  SUCCEEDED: 'success',
  POSTED: 'success',
  COMPLETED: 'success',
  SENT: 'success',
  PAID: 'success',
  PAID_OFF: 'info',
  SUBMITTED: 'warning',
  AWAITING_DOCUMENTS: 'warning',
  PENDING: 'warning',
  PENDING_DISBURSEMENT: 'warning',
  PARTIAL: 'warning',
  UNKNOWN: 'warning',
  DRAFT: 'neutral',
  INACTIVE: 'neutral',
  CANCELLED: 'neutral',
  LAPSED: 'neutral',
  SUPERSEDED: 'neutral',
  WITHDRAWN: 'neutral',
  EXPIRED: 'neutral',
  SKIPPED: 'neutral',
  REVERSED: 'neutral',
  REJECTED: 'danger',
  FAILED: 'danger',
  DISBURSEMENT_FAILED: 'danger',
  WRITTEN_OFF: 'danger',
  BLOCKED: 'danger',
  OVERDUE: 'danger',
  DUE_TODAY: 'warning',
  DUE: 'warning',
  UPCOMING: 'neutral',
  MISSING: 'danger',
};

/** A status as a colour-coded badge, labelled from `lending.status.*`. */
export function LendingStatus({
  status,
  className,
}: Readonly<{ status: string; className?: string }>) {
  const t = useTranslations('lending.status');
  return (
    <StatusBadge
      status={status}
      map={LENDING_TONES}
      label={t.has(status) ? t(status) : humanize(status)}
      className={className}
    />
  );
}

/** The translated label alone (filters, exports of what is on screen). */
export function useStatusLabel(): (status: string) => string {
  const t = useTranslations('lending.status');
  return (status) => (t.has(status) ? t(status) : humanize(status));
}
