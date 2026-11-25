'use client';

import { LogOut, Phone, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { describeError } from '@/shared/errors/error-messages';
import { Button } from '@/shared/ui/button';
import { Switch } from '@/shared/ui/choice';
import { Card } from '@/shared/ui/card';
import { Skeleton } from '@/shared/ui/feedback';
import { Label } from '@/shared/ui/input';
import { toast } from '@/shared/ui/toaster';
import { LocaleSwitcher } from '@/shared/i18n/locale-switcher';
import { QueryError } from '../components/shared/query-error';
import { useMoney } from '../hooks/use-money';
import { displayPhone } from '../lib/format';
import { useBorrowerDate } from './borrower-format';
import { DocumentList } from './document-list';
import {
  useLogout,
  useOffersChoice,
  useMe,
  useProfile,
  useRefreshAccounts,
} from './use-borrower-app';

/** The borrower: their bank accounts, documents, borrowing so far, language and sign-out. */
export function BorrowerProfilePage({
  locales,
}: Readonly<{ locales: Array<{ code: string; label: string }> }>) {
  const t = useTranslations('lending.app.me');
  const te = useTranslations('errors');
  const date = useBorrowerDate();
  const money = useMoney();
  const me = useMe();
  const profile = useProfile();
  const refresh = useRefreshAccounts();
  const logout = useLogout();
  const offers = useOffersChoice();
  if (profile.isPending)
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-24 w-full rounded-surface" />
        <Skeleton className="h-28 w-full rounded-surface" />
        <Skeleton className="h-40 w-full rounded-surface" />
      </div>
    );
  if (profile.error || !profile.data)
    return <QueryError error={profile.error} onRetry={() => profile.refetch()} />;
  const p = profile.data;
  const loans = Object.values(p.loansByStatus).reduce((sum, n) => sum + n, 0);

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <p className="text-lg font-bold">{me.data?.fullName ?? t('borrower')}</p>
        <p className="text-sm text-muted-foreground">{displayPhone(me.data?.phoneNumber)}</p>
        <p className="mt-2 text-xs text-muted-foreground">
          {t('history', { count: loans, amount: money(p.borrowed) })}
        </p>
      </Card>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="font-bold">{t('accounts')}</h2>
          <Button
            size="sm"
            variant="ghost"
            loading={refresh.isPending}
            onClick={async () => {
              try {
                await refresh.mutateAsync();
                toast.success(t('refreshed'));
              } catch (e) {
                toast.error(describeError(e, te).message);
              }
            }}
          >
            <RefreshCw aria-hidden />
            {t('refresh')}
          </Button>
        </div>
        {p.accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noAccounts')}</p>
        ) : (
          <ul className="divide-y divide-border rounded-surface border border-border bg-surface text-sm">
            {p.accounts.map((a) => (
              <li key={a.accountNumber} className="px-3 py-2">
                <p className="font-mono font-semibold">{a.accountNumber}</p>
                <p className="text-xs text-muted-foreground">
                  {a.accountName ?? ''} · {t('verified', { date: date(a.verifiedAt) })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="font-bold">{t('documents')}</h2>
        {p.documents.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noDocuments')}</p>
        ) : (
          <DocumentList items={p.documents} />
        )}
      </section>

      <section className="flex items-center justify-between rounded-surface border border-border bg-surface p-3">
        <span className="text-sm">{t('language')}</span>
        <LocaleSwitcher locales={locales} />
      </section>

      <section className="flex items-center justify-between gap-4 rounded-surface border border-border bg-surface p-3">
        <div className="min-w-0">
          <Label htmlFor="offers-by-sms" className="text-sm">
            {t('offers')}
          </Label>
          <p className="text-xs text-muted-foreground">{t('offersHelp')}</p>
        </div>
        <Switch
          id="offers-by-sms"
          checked={p.offersBySms}
          disabled={offers.isPending}
          onCheckedChange={async (accepts) => {
            try {
              await offers.mutateAsync(accepts);
              toast.success(accepts ? t('offersOn') : t('offersOff'));
            } catch (e) {
              toast.error(describeError(e, te).message);
            }
          }}
        />
      </section>

      {p.supportPhone ? (
        <Button asChild variant="outline" className="w-full">
          <a href={`tel:${p.supportPhone}`}>
            <Phone aria-hidden />
            {t('support', { phone: p.supportPhone })}
          </a>
        </Button>
      ) : null}
      {/* Real sessions belong to the super app (signing out here only leads to a
          page asking to open the app again); test sessions can switch borrower. */}
      {me.data?.isTest ? (
        <Button
          variant="ghost"
          className="w-full"
          loading={logout.isPending}
          onClick={async () => {
            await logout.mutateAsync().catch(() => undefined);
            window.location.replace('/connect?test=1');
          }}
        >
          <LogOut aria-hidden />
          {t('signOut')}
        </Button>
      ) : null}
    </div>
  );
}
