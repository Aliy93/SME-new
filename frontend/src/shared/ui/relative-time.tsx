'use client';

import { useEffect, useState } from 'react';
import { formatDateTime, formatRelative } from '@/shared/lib/format';

/**
 * "3 minutes ago" that is safe for SSR and stays fresh.
 *
 * The server and the browser render a few seconds apart, so the text can
 * legitimately differ at hydration; that single text node opts out of the
 * mismatch check. Afterwards it re-renders every `refreshMs`. The absolute
 * date is kept in `dateTime` (machines) and `title` (hover).
 */
export function RelativeTime({
  value,
  locale,
  className,
  refreshMs = 30_000,
}: Readonly<{
  value: string | Date;
  locale: string;
  className?: string;
  refreshMs?: number;
}>) {
  const date = typeof value === 'string' ? new Date(value) : value;
  const time = date.getTime();
  // A new value is measured against the clock as it is now: a job that has just
  // run read "in 1 second" against the clock of the previous render.
  const [clock, setClock] = useState(() => ({ time, now: Date.now() }));
  if (clock.time !== time) setClock({ time, now: Math.max(Date.now(), clock.now) });
  const { now } = clock;
  useEffect(() => {
    const timer = setInterval(() => setClock((c) => ({ ...c, now: Date.now() })), refreshMs);
    return () => clearInterval(timer);
  }, [refreshMs]);

  return (
    <time
      dateTime={date.toISOString()}
      title={formatDateTime(date, locale)}
      className={className}
      suppressHydrationWarning
    >
      {formatRelative(date, locale, now)}
    </time>
  );
}
