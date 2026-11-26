'use client';

import { Check, Landmark, Loader2, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
import { toast } from '@/shared/ui/toaster';
import { displayPhone } from '../lib/format';
import { btn, MiniSheet, Notice, Pill, ToneIcon } from './mini/ui';
import { useChooseAccount, useMe, useRefreshAccounts } from './use-borrower-app';

export interface ChooserAccount {
  accountNumber: string;
  accountName: string | null;
  /** The account in use: chosen, or the only one. */
  chosen: boolean;
}

/** Several accounts and none chosen: the borrower has to choose before going on. */
export const mustChoose = (accounts: readonly ChooserAccount[]): boolean =>
  accounts.length > 1 && !accounts.some((a) => a.chosen);

/**
 * Choosing the account in use, as gebeya-new's account selector: the NIB
 * accounts the bank lists for the borrower's number, the one in use marked,
 * and the way to load them from the bank again. A choice is saved on the
 * server: loans are paid into that account and the limit comes from its
 * records, so it is worked out again (the app shows "checking" meanwhile).
 *
 * `required`: the borrower holds several accounts and has not chosen; the
 * sheet cannot be dismissed until they do.
 */
export function AccountChooser({
  open,
  onOpenChange,
  accounts,
  required = false,
  onChosen,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: readonly ChooserAccount[];
  required?: boolean;
  onChosen?: (accountNumber: string) => void;
}>) {
  const t = useTranslations('lending.app.accounts');
  const tm = useTranslations('lending.app.me');
  const te = useTranslations('errors');
  const me = useMe();
  const choose = useChooseAccount();
  const refresh = useRefreshAccounts();
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = choose.isPending || refresh.isPending;

  const pick = async (accountNumber: string) => {
    if (busy) return;
    setError(null);
    setWorking(accountNumber);
    try {
      await choose.mutateAsync(accountNumber);
      toast.success(t('saved'));
      onChosen?.(accountNumber);
      onOpenChange(false);
    } catch (e) {
      setError(describeError(e, te).message);
    } finally {
      setWorking(null);
    }
  };

  const load = async () => {
    if (busy) return;
    setError(null);
    try {
      await refresh.mutateAsync();
      toast.success(tm('refreshed'));
    } catch (e) {
      setError(describeError(e, te).message);
    }
  };

  return (
    <MiniSheet
      open={open}
      onOpenChange={(next) => (required || busy ? undefined : onOpenChange(next))}
      required={required}
      title={t('title')}
      description={t('help')}
      footer={
        <button type="button" className={cn(btn.soft, 'w-full')} disabled={busy} onClick={load}>
          <RefreshCw
            className={refresh.isPending ? 'animate-spin motion-reduce:animate-none' : undefined}
            aria-hidden
          />
          {t('load')}
        </button>
      }
    >
      <div className="space-y-4">
        {me.data?.phoneNumber ? (
          <p className="text-[13px] text-stone-500">
            {t('registeredTo')}{' '}
            <span className="font-semibold text-stone-800 tabular-nums">
              {displayPhone(me.data.phoneNumber)}
            </span>
          </p>
        ) : null}

        {error ? (
          <Notice tone="red" role="alert">
            {error}
          </Notice>
        ) : null}

        {accounts.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-stone-200 bg-white px-4 py-6 text-center text-sm text-stone-500">
            {t('none')}
          </p>
        ) : (
          <ul className="space-y-2">
            {accounts.map((a) => {
              const inUse = a.chosen;
              return (
                <li key={a.accountNumber}>
                  <button
                    type="button"
                    aria-pressed={inUse}
                    disabled={busy}
                    onClick={() => (inUse ? onOpenChange(false) : void pick(a.accountNumber))}
                    className={cn(
                      'mini-pressable flex w-full items-center gap-3 rounded-2xl bg-white p-3.5 text-start ring-inset focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none disabled:opacity-60',
                      inUse ? 'ring-2 ring-emerald-600' : 'ring-1 ring-stone-200 hover:bg-stone-50',
                    )}
                  >
                    <ToneIcon tone={inUse ? 'green' : 'neutral'}>
                      <Landmark />
                    </ToneIcon>
                    <span className="min-w-0 flex-1">
                      <span className="block font-mono text-[15px] font-semibold tracking-wide text-stone-900">
                        {a.accountNumber}
                      </span>
                      <span className="block truncate text-[13px] text-stone-500">
                        {a.accountName ?? t('unnamed')}
                      </span>
                    </span>
                    {working === a.accountNumber ? (
                      <Loader2
                        className="size-5 shrink-0 animate-spin text-stone-500 motion-reduce:animate-none"
                        aria-hidden
                      />
                    ) : inUse ? (
                      <Pill tone="green">
                        <Check aria-hidden />
                        {t('inUse')}
                      </Pill>
                    ) : (
                      <span className="shrink-0 text-sm font-semibold text-gold-ink">
                        {t('use')}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </MiniSheet>
  );
}
