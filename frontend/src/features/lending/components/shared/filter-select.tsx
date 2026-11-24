'use client';

import { Select, type SelectOption } from '@/shared/ui/choice';

const ALL = '__all__';

/**
 * A toolbar filter: a select whose first choice means "no filter". (Radix
 * selects cannot hold an empty value, so "all" travels as a sentinel.)
 */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
  allLabel,
  className = 'w-44',
}: Readonly<{
  /** Accessible name, e.g. "Status". */
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  /** Label of the "no filter" choice; omit when one must always be chosen. */
  allLabel?: string;
  className?: string;
}>) {
  return (
    <Select
      aria-label={label}
      className={className}
      value={value || (allLabel ? ALL : undefined)}
      onValueChange={(next) => onChange(next === ALL ? '' : next)}
      options={allLabel ? [{ value: ALL, label: allLabel }, ...options] : options}
      placeholder={label}
    />
  );
}
