'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { useUiSettings } from '@/shared/ui/ui-settings';

/**
 * Filters, paging and the open record kept in the URL, so a list can be
 * linked, refreshed and navigated back to exactly as it was.
 *
 *   const url = useUrlState();
 *   url.get('status')            // '' when absent
 *   url.set({ status: 'ACTIVE', page: null })   // null or '' removes a key
 */
export function useUrlState() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { pagination } = useUiSettings();

  const set = useCallback(
    (patch: Record<string, string | number | null | undefined>) => {
      const next = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === undefined || value === '') next.delete(key);
        else next.set(key, String(value));
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  return useMemo(
    () => ({
      get: (key: string) => params.get(key) ?? '',
      page: Math.max(1, Number(params.get('page')) || 1),
      pageSize: Math.min(
        pagination.maxPageSize,
        Math.max(1, Number(params.get('pageSize')) || pagination.pageSize),
      ),
      set,
      /** Changes a filter and goes back to the first page. */
      filter: (patch: Record<string, string | number | null | undefined>) =>
        set({ ...patch, page: null }),
    }),
    [params, pagination.maxPageSize, pagination.pageSize, set],
  );
}

export type UrlState = ReturnType<typeof useUrlState>;
