'use client';

import { Check, Landmark, Languages, LogOut, MessageSquareText, Phone } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { describeError } from '@/shared/errors/error-messages';
import { useChangeLocale } from '@/shared/i18n/use-change-locale';
import { cn } from '@/shared/lib/cn';
import { Switch } from '@/shared/ui/choice';
import { toast } from '@/shared/ui/toaster';
import { useMoney } from '../hooks/use-money';
import { displayPhone } from '../lib/format';
import { useBorrowerDate } from './borrower-format';
import { DocumentList } from './document-list';
import { MiniHeader, MiniMain } from './mini/mini-shell';
import { AccountChooser } from './account-chooser';
import { btn, card, MiniQueryError, Pill, SectionHeading, Skeleton, ToneIcon } from './mini/ui';
import { clearPendingPayment } from './payment-watch';
import { useLogout, useOffersChoice, useMe, useProfile } from './use-borrower-app';

/** "Abebe Kebede" → "AK": the borrower's avatar. */
function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return parts
    .slice(0, 2)
    .map((p) => [...p][0] ?? '')
    .join('')
    .toUpperCase();
}

/** The borrower: their bank accounts, documents, borrowing so far, language, offers and sign-out. */
export function BorrowerProfilePage({
  locales,
}: Readonly<{ locales: Array<{ code: string; label: string }> }>) {
  const t = useTranslations('lending.app.me');
  const tp = useTranslations('lending.app.profile');
  const ta = useTranslations('lending.app.accounts');
  const te = useTranslations('errors');
  const date = useBorrowerDate();
  const money = useMoney();
  const locale = useLocale();
  const me = useMe();
  const profile = useProfile();
  const [choosing, setChoosing] = useState(false);
  const logout = useLogout();
  const offers = useOffersChoice();
  const changeLocale = useChangeLocale();
  const header = <MiniHeader title={t('title')} />;

  if (profile.isPending) {
    return (
      <>
        {header}
        <MiniMain busy>
          <Skeleton className="h-28 rounded-3xl" />
          <Skeleton className="h-32 rounded-3xl" />
          <Skeleton className="h-40 rounded-3xl" />
        </MiniMain>
      </>
    );
  }
  if (profile.error || !profile.data) {
    return (
      <>
        {header}
        <MiniMain>
          <MiniQueryError error={profile.error} onRetry={() => profile.refetch()} />
        </MiniMain>
      </>
    );
  }
  const p = profile.data;
  const loans = Object.values(p.loansByStatus).reduce((sum, n) => sum + n, 0);
  const name = me.data?.fullName ?? t('borrower');

  return (
    <>
      {header}
      <MiniMain>
        <section className={cn(card, 'mini-rise flex items-center gap-4 p-5')}>
          <span
            aria-hidden
            className="flex size-14 shrink-0 items-center justify-center rounded-full bg-gold text-lg font-extrabold text-stone-900"
          >
            {initials(me.data?.fullName) || <Landmark className="size-6" />}
          </span>
          <div className="min-w-0">
            <p className="truncate text-lg font-bold text-stone-900">{name}</p>
            <p className="text-sm text-stone-500 tabular-nums">
              {displayPhone(me.data?.phoneNumber)}
            </p>
            <p className="mt-1 text-xs text-stone-500">
              {t('history', { count: loans, amount: money(p.borrowed) })}
            </p>
          </div>
        </section>

        <section>
          <SectionHeading
            title={t('accounts')}
            action={
              <button type="button" className={btn.link} onClick={() => setChoosing(true)}>
                {p.accounts.some((a) => a.chosen) ? ta('change') : ta('choose')}
              </button>
            }
          />
          {p.accounts.length === 0 ? (
            <p className="rounded-3xl border border-dashed border-stone-200 bg-white px-4 py-6 text-center text-sm text-stone-500">
              {t('noAccounts')}
            </p>
          ) : (
            <ul className={cn(card, 'divide-y divide-stone-100 overflow-hidden')}>
              {p.accounts.map((a) => (
                <li key={a.accountNumber} className="flex items-center gap-3 px-4 py-3.5">
                  <ToneIcon tone={a.chosen ? 'green' : 'neutral'}>
                    <Landmark />
                  </ToneIcon>
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-[15px] font-semibold tracking-wide text-stone-900">
                      {a.accountNumber}
                    </p>
                    <p className="truncate text-[13px] text-stone-500">
                      {[a.accountName, t('verified', { date: date(a.verifiedAt) })]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  {a.chosen ? (
                    <Pill tone="green">
                      <Check aria-hidden />
                      {ta('inUse')}
                    </Pill>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <SectionHeading title={t('documents')} />
          {p.documents.length === 0 ? (
            <p className="rounded-3xl border border-dashed border-stone-200 bg-white px-4 py-6 text-center text-sm text-stone-500">
              {t('noDocuments')}
            </p>
          ) : (
            <DocumentList items={p.documents} />
          )}
        </section>

        <section className={cn(card, 'divide-y divide-stone-100 overflow-hidden')}>
          <div className="flex items-center gap-3 px-4 py-3.5">
            <ToneIcon>
              <Languages />
            </ToneIcon>
            <span
              id="language-label"
              className="min-w-0 flex-1 text-[15px] font-semibold text-stone-900"
            >
              {t('language')}
            </span>
            <div
              role="group"
              aria-labelledby="language-label"
              className="flex shrink-0 rounded-full bg-stone-100 p-1"
            >
              {locales.map((l) => {
                const on = l.code === locale;
                return (
                  <button
                    key={l.code}
                    type="button"
                    aria-pressed={on}
                    lang={l.code}
                    disabled={changeLocale.isPending}
                    onClick={() => (on ? undefined : changeLocale.mutate(l.code))}
                    className={cn(
                      'h-8 rounded-full px-3 text-[13px] font-semibold transition focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none',
                      on ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600',
                    )}
                  >
                    {l.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center gap-3 px-4 py-3.5">
            <ToneIcon>
              <MessageSquareText />
            </ToneIcon>
            <div className="min-w-0 flex-1">
              <label htmlFor="offers-by-sms" className="text-[15px] font-semibold text-stone-900">
                {tp('offers')}
              </label>
              <p className="text-[13px] leading-snug text-stone-500">{tp('offersHelp')}</p>
            </div>
            <Switch
              id="offers-by-sms"
              checked={p.offersBySms}
              disabled={offers.isPending}
              onCheckedChange={async (accepts) => {
                try {
                  await offers.mutateAsync(accepts);
                  toast.success(accepts ? tp('offersOn') : tp('offersOff'));
                } catch (e) {
                  toast.error(describeError(e, te).message);
                }
              }}
            />
          </div>
        </section>

        {p.supportPhone ? (
          <a href={`tel:${p.supportPhone}`} className={cn(btn.outline, 'w-full')}>
            <Phone aria-hidden />
            {t('support', { phone: p.supportPhone })}
          </a>
        ) : null}
        {/* Real sessions belong to the super app (signing out here only leads to a
            page asking to open the app again); test sessions can switch borrower. */}
        {me.data?.isTest ? (
          <button
            type="button"
            className={cn(btn.ghost, 'w-full')}
            disabled={logout.isPending}
            onClick={async () => {
              await logout.mutateAsync().catch(() => undefined);
              // The next borrower on this phone must not see this one's payment.
              clearPendingPayment();
              window.location.replace('/connect?test=1');
            }}
          >
            <LogOut aria-hidden />
            {t('signOut')}
          </button>
        ) : null}
      </MiniMain>

      <AccountChooser open={choosing} onOpenChange={setChoosing} accounts={p.accounts} />
    </>
  );
}
