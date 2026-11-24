'use client';

import { useTranslations } from 'next-intl';
import { StatusBadge } from '@/shared/ui/badge';
import { LENDING_TONES } from '../components/shared/lending-status';
import { humanize } from '../lib/format';

/**
 * A status in the borrower's words ("Sending to your account", not "Awaiting
 * disbursement"): `lending.app.status` first, the shared labels otherwise.
 */
export function BorrowerStatus({
  status,
  className,
}: Readonly<{ status: string; className?: string }>) {
  const t = useTranslations('lending.app.status');
  const shared = useTranslations('lending.status');
  const label = t.has(status) ? t(status) : shared.has(status) ? shared(status) : humanize(status);
  return <StatusBadge status={status} map={LENDING_TONES} label={label} className={className} />;
}
