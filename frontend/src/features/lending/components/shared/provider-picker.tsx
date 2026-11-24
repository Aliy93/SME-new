'use client';

import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { useProviders } from '../../hooks/use-catalogue';
import type { UrlState } from '../../hooks/use-url-state';
import { FilterSelect } from './filter-select';

/**
 * The provider a per-provider screen (scoring, customer lists, accounting)
 * works on, kept in the URL (`providerId`). Provider staff only ever get
 * their own, so it is chosen for them.
 */
export function useProviderChoice(url: UrlState) {
  const providers = useProviders();
  const list = providers.data ?? [];
  const chosen = url.get('providerId');
  const providerId = list.some((p) => p.id === chosen) ? chosen : (list[0]?.id ?? '');
  useEffect(() => {
    if (!chosen && providerId) url.set({ providerId });
  }, [chosen, providerId, url]);
  return { providerId, providers: list, loading: providers.isPending };
}

export function ProviderPicker({
  url,
  providers,
  providerId,
}: Readonly<{
  url: UrlState;
  providers: Array<{ id: string; name: string }>;
  providerId: string;
}>) {
  const t = useTranslations('lending.fields');
  if (providers.length <= 1) return null;
  return (
    <FilterSelect
      label={t('provider')}
      value={providerId}
      onChange={(next) => url.set({ providerId: next })}
      options={providers.map((p) => ({ value: p.id, label: p.name }))}
      className="w-56"
    />
  );
}
