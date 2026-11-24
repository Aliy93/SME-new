'use client';

import { AlertCircle, FlaskConical, Landmark } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { describeError } from '@/shared/errors/error-messages';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Alert } from '@/shared/ui/feedback';
import { Input, Label } from '@/shared/ui/input';
import { Spinner } from '@/shared/ui/spinner';
import { useBranding, useConnect, useTestLogin } from './use-borrower-app';

/**
 * Where the super app opens the lending app. With the customer's token (the
 * Authorization header, or `?token=` for builds that cannot set one) it signs
 * the borrower in and goes on to the requested page. Without one it explains
 * how to get here — and, on a development environment, offers the test sign-in.
 */
export function ConnectPage({
  superAppToken,
  next,
}: Readonly<{ superAppToken: string | null; next: string }>) {
  const t = useTranslations('lending.app.connect');
  const te = useTranslations('errors');
  const branding = useBranding();
  const connect = useConnect();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const brand = branding.data?.name ?? 'SME Lending';

  const run = async () => {
    if (!superAppToken) return;
    setError(null);
    try {
      await connect.mutateAsync({ superAppToken });
      // A full navigation, so the next page renders with the new cookie.
      window.location.replace(next);
    } catch (e) {
      setError(describeError(e, te).message);
    }
  };

  useEffect(() => {
    if (started.current || !superAppToken) return;
    started.current = true;
    void run();
  });

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm space-y-6 text-center">
        <div className="flex flex-col items-center gap-3">
          {branding.data?.logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- the platform logo, an inline data: URI
            <img src={branding.data.logo} alt="" className="size-12 object-contain" />
          ) : (
            <Landmark className="size-12 text-primary" aria-hidden />
          )}
          {superAppToken ? null : (
            <>
              <h1 className="text-lg font-semibold">{t('openFromSuperApp', { brand })}</h1>
              <p className="text-sm text-muted-foreground">{t('why')}</p>
            </>
          )}
        </div>
        {superAppToken ? (
          error ? (
            <div className="space-y-3">
              <p className="flex items-center justify-center gap-2 text-sm text-danger">
                <AlertCircle className="size-4" aria-hidden />
                {error}
              </p>
              <Button onClick={run}>{t('retry')}</Button>
            </div>
          ) : (
            <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Spinner size="sm" decorative />
              {t('connecting', { brand })}
            </p>
          )
        ) : branding.data?.testLoginEnabled ? (
          <TestLogin next={next} />
        ) : null}
      </div>
    </main>
  );
}

function TestLogin({ next }: Readonly<{ next: string }>) {
  const t = useTranslations('lending.app.connect');
  const te = useTranslations('errors');
  const login = useTestLogin();
  const [phone, setPhone] = useState('');
  const [fullName, setFullName] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Card className="space-y-3 p-4 text-start">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <FlaskConical className="size-4 text-warning" aria-hidden />
        {t('testTitle')}
      </p>
      <p className="text-xs text-muted-foreground">{t('testHelp')}</p>
      <form
        className="space-y-3"
        onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          try {
            await login.mutateAsync({ phone, fullName: fullName || undefined });
            window.location.replace(next);
          } catch (err) {
            setError(describeError(err, te).message);
          }
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="test-phone">{t('phone')}</Label>
          <Input
            id="test-phone"
            inputMode="tel"
            placeholder="0911223344"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="test-name">{t('name')}</Label>
          <Input
            id="test-name"
            value={fullName}
            maxLength={100}
            onChange={(e) => setFullName(e.target.value)}
          />
        </div>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Button type="submit" className="w-full" loading={login.isPending} disabled={!phone.trim()}>
          {t('signIn')}
        </Button>
      </form>
    </Card>
  );
}
