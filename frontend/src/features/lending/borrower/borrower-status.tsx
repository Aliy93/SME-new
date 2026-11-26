'use client';

import { useTranslations } from 'next-intl';
import { humanize } from '../lib/format';
import { Pill, statusTone } from './mini/ui';

/**
 * A status in the borrower's words ("Sending to your account", not "Awaiting
 * disbursement"): `lending.app.status` first, the shared labels otherwise.
 * Coloured like the console's badges, as a mini-app pill.
 */
export function BorrowerStatus({
  status,
  className,
}: Readonly<{ status: string; className?: string }>) {
  const t = useTranslations('lending.app.status');
  const shared = useTranslations('lending.status');
  const label = t.has(status) ? t(status) : shared.has(status) ? shared(status) : humanize(status);
  return (
    <Pill tone={statusTone(status)} className={className}>
      {label}
    </Pill>
  );
}
