'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo } from 'react';
import { apiFetch } from '@/infrastructure/api/api-fetch';
import { formatMoneyWith, moneyFormatFrom, type MoneyFormat } from '@/shared/lib/money';
import type { SettingsData, SettingValue } from '../types';

/** Settings hooks: component → hook → /api/settings → NestJS. */
const BASE = '/api/settings';
export const settingsKeys = {
  all: ['settings'] as const,
  admin: ['settings', 'admin'] as const,
  public: ['settings', 'public'] as const,
};

/** Every setting with its definition (administration screen). */
export function useSettings() {
  return useQuery({
    queryKey: settingsKeys.admin,
    queryFn: async ({ signal }) => (await apiFetch<SettingsData>(BASE, { signal })).data,
  });
}

export function useUpdateSettings() {
  return useMutation({
    /** The saved settings, the backend's message, and the approval when sensitive keys went to one. */
    mutationFn: async (values: Record<string, SettingValue>) => {
      const res = await apiFetch<SettingsData>(BASE, { method: 'PATCH', body: { values } });
      const approval = (res.meta as { approval?: { id: string } } | undefined)?.approval ?? null;
      return { data: res.data, message: res.message, approvalId: approval?.id ?? null };
    },
    meta: { invalidates: [settingsKeys.all] },
  });
}

/** Branding and formats every signed-in staff user may read (cached; changes are rare). */
export function usePublicSettings(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: settingsKeys.public,
    queryFn: async ({ signal }) =>
      (await apiFetch<{ values: Record<string, SettingValue> }>(`${BASE}/public`, { signal })).data
        .values,
    staleTime: 10 * 60_000,
    enabled: options.enabled ?? true,
    meta: { backgroundErrorToast: false },
  });
}

/**
 * The "format.*" values for screens whose users have no staff session (the
 * borrower app reads them from its branding): inside it, useFormats uses
 * these and never asks /api/settings/public, which answers staff only.
 */
const FormatValuesContext = createContext<Record<string, SettingValue> | null>(null);
export const FormatValuesProvider = FormatValuesContext.Provider;

/**
 * The product's money format, with a ready formatter. Until the settings load
 * (or if they cannot be read) the defaults apply, so amounts always render.
 *
 *   const { money } = useFormats();
 *   money(1250) → "ETB 1,250.00"
 */
export function useFormats(): {
  format: MoneyFormat;
  money: (value: number, currencyCode?: string) => string;
} {
  const provided = useContext(FormatValuesContext);
  const { data: fetched } = usePublicSettings({ enabled: provided === null });
  const data = provided ?? fetched;
  return useMemo(() => {
    const format = moneyFormatFrom(data);
    return {
      format,
      money: (value: number, currencyCode?: string) => formatMoneyWith(value, format, currencyCode),
    };
  }, [data]);
}
