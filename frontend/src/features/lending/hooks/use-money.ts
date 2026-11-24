'use client';

import { useCallback } from 'react';
import { useFormats } from '@/features/settings/hooks/use-settings';

/**
 * Amounts on the lending screens. The API carries money as integer minor
 * units (santim), so nothing drifts on the way; this is the one place they
 * become text, in the product's money format ("format.*" settings).
 *
 *   const money = useMoney();
 *   money(125000) → "ETB 1,250.00"
 */
export function useMoney(): (minorUnits: number | null | undefined, currency?: string) => string {
  const { money } = useFormats();
  return useCallback(
    (minorUnits, currency) =>
      minorUnits === null || minorUnits === undefined ? '—' : money(minorUnits / 100, currency),
    [money],
  );
}

/** Minor units as the plain decimal text a form field shows ("1250.00"). */
export function minorToInput(minorUnits: number): string {
  const sign = minorUnits < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minorUnits));
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
