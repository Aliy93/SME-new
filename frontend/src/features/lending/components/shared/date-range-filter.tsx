'use client';

import { useTranslations } from 'next-intl';
import { Input, Label } from '@/shared/ui/input';
import type { UrlState } from '../../hooks/use-url-state';

/** "From" and "To" dates of a list or report, kept in the URL (`from`, `to`). */
export function DateRangeFilter({
  url,
  defaults,
}: Readonly<{ url: UrlState; defaults: { from: string; to: string } }>) {
  const t = useTranslations('lending.fields');
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Label htmlFor="range-from" className="text-xs">
        {t('from')}
      </Label>
      <Input
        id="range-from"
        type="date"
        className="h-[30px] w-36"
        value={url.get('from') || defaults.from}
        max={url.get('to') || defaults.to}
        onChange={(e) => url.filter({ from: e.target.value })}
      />
      <Label htmlFor="range-to" className="text-xs">
        {t('to')}
      </Label>
      <Input
        id="range-to"
        type="date"
        className="h-[30px] w-36"
        value={url.get('to') || defaults.to}
        min={url.get('from') || defaults.from}
        onChange={(e) => url.filter({ to: e.target.value })}
      />
    </span>
  );
}

/** The range a screen shows: what the URL says, or its default window. */
export function rangeOf(url: UrlState, defaults: { from: string; to: string }) {
  return { from: url.get('from') || defaults.from, to: url.get('to') || defaults.to };
}
