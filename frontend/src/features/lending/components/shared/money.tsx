'use client';

import { cn } from '@/shared/lib/cn';
import { useMoney } from '../../hooks/use-money';

/** An amount (minor units) in the product's money format, in tabular figures. */
export function Money({
  value,
  currency,
  muted,
  strong,
  negative,
  className,
}: Readonly<{
  value: number | null | undefined;
  currency?: string;
  /** Zero amounts fade, so a column of figures reads at a glance. */
  muted?: boolean;
  strong?: boolean;
  /** Colours amounts below zero (or above, for "owed" columns pass the sign you mean). */
  negative?: boolean;
  className?: string;
}>) {
  const money = useMoney();
  return (
    <span
      className={cn(
        'tabular whitespace-nowrap',
        strong && 'font-semibold',
        muted && !value && 'text-muted-foreground',
        negative && (value ?? 0) < 0 && 'text-danger',
        className,
      )}
    >
      {money(value, currency)}
    </span>
  );
}
