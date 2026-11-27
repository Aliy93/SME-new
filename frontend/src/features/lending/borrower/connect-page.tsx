'use client';

import { FlaskConical, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { describeError } from '@/shared/errors/error-messages';
import { cn } from '@/shared/lib/cn';
import { btn, card, Notice } from './mini/ui';
import { useBranding, useConnect, useTestLogin } from './use-borrower-app';

const FIELD =
  'h-12 w-full rounded-2xl bg-stone-100 px-4 text-[15px] text-stone-900 outline-none ring-1 ring-transparent ring-inset placeholder:text-stone-400 focus:bg-white focus:ring-2 focus:ring-gold-deep';

interface Failure {
  message: string;
  reference: string | null;
}

/**
 * Where the super app opens the lending app, in gebeya-new's look: the
 * platform's mark while the borrower is signed in securely, a clear way to
 * try again when it fails. With the customer's token (the Authorization
 * header, or `?token=` for builds that cannot set one) it signs the borrower
 * in and goes on to the requested page. Without one it explains how to get
 * here — and, on a development environment, offers the test sign-in.
 */
export function ConnectPage({
  superAppToken,
  next,
}: Readonly<{ superAppToken: string | null; next: string }>) {
  const t = useTranslations('lending.app.connect');
  const te = useTranslations('errors');
  const branding = useBranding();
  const connect = useConnect();
  const [failure, setFailure] = useState<Failure | null>(null);
  const started = useRef(false);
  const brand = branding.data?.name ?? 'SME Lending';

  const run = async () => {
    if (!superAppToken) return;
    setFailure(null);
    try {
      await connect.mutateAsync({ superAppToken });
      // A full navigation, so the next page renders with the new cookie.
      window.location.replace(next);
    } catch (e) {
      const { message, correlationId } = describeError(e, te);
      setFailure({ message, reference: correlationId ?? null });
    }
  };

  useEffect(() => {
    if (started.current || !superAppToken) return;
    started.current = true;
    void run();
  });

  const logo = (
    // eslint-disable-next-line @next/next/no-img-element -- the platform logo may be an inline data: URI
    <img
      src={branding.data?.logo || '/brand/nib-logo.png'}
      alt=""
      className="size-16 object-contain"
    />
  );

  if (superAppToken && failure) {
    return (
      <main className="mini-app mini-rise mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center px-6 text-center">
        <span
          className="flex size-16 items-center justify-center rounded-full bg-red-50 text-red-600 ring-1 ring-red-600/15 ring-inset"
          aria-hidden
        >
          <ShieldAlert className="size-7" />
        </span>
        <h1 className="mt-5 text-xl font-bold text-stone-900">{t('failedTitle')}</h1>
        <p className="mt-2 text-sm leading-relaxed text-stone-600" role="alert">
          {failure.message}
        </p>
        <p className="mt-1 text-sm leading-relaxed text-stone-600">{t('failedHelp', { brand })}</p>
        <button
          type="button"
          className={cn(btn.primary, 'mt-6 w-full')}
          disabled={connect.isPending}
          onClick={run}
        >
          {connect.isPending ? (
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <RefreshCw aria-hidden />
          )}
          {t('retry')}
        </button>
        {failure.reference ? (
          <details className="mt-6 w-full text-start text-xs text-stone-500">
            <summary className="cursor-pointer text-center">{t('forSupport')}</summary>
            <p className="mt-2 rounded-xl bg-stone-100 p-3 font-mono break-words select-all">
              {failure.reference}
            </p>
          </details>
        ) : null}
      </main>
    );
  }

  if (superAppToken) {
    return (
      <main className="mini-app flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        {logo}
        <div>
          <p className="text-lg font-extrabold tracking-tight text-stone-900">{brand}</p>
          <p
            role="status"
            className="mt-1 flex items-center justify-center gap-2 text-sm text-stone-500"
          >
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            {t('connecting', { brand })}
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="mini-app flex min-h-dvh items-center justify-center px-5 py-10">
      <div className="mini-rise w-full max-w-sm space-y-6 text-center">
        <div className="flex flex-col items-center gap-3">
          {logo}
          <h1 className="text-xl font-bold text-stone-900">{t('openFromSuperApp', { brand })}</h1>
          <p className="text-sm leading-relaxed text-stone-600">{t('why')}</p>
        </div>
        {branding.data?.testLoginEnabled ? <TestLogin next={next} /> : null}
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
    <div className={cn(card, 'space-y-4 p-5 text-start')}>
      <div className="flex items-start gap-3">
        <span
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-800 ring-1 ring-amber-600/20 ring-inset"
          aria-hidden
        >
          <FlaskConical className="size-[18px]" />
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-stone-900">{t('testTitle')}</p>
          <p className="text-[13px] leading-snug text-stone-500">{t('testHelp')}</p>
        </div>
      </div>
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
        <div className="space-y-1.5">
          <label htmlFor="test-phone" className="text-xs font-medium text-stone-500">
            {t('phone')}
          </label>
          <input
            id="test-phone"
            className={FIELD}
            inputMode="tel"
            autoComplete="tel"
            placeholder="0911223344"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="test-name" className="text-xs font-medium text-stone-500">
            {t('name')}
          </label>
          <input
            id="test-name"
            className={FIELD}
            autoComplete="name"
            value={fullName}
            maxLength={100}
            onChange={(e) => setFullName(e.target.value)}
          />
        </div>
        {error ? (
          <Notice tone="red" role="alert">
            {error}
          </Notice>
        ) : null}
        <button
          type="submit"
          className={cn(btn.primary, 'w-full')}
          disabled={!phone.trim() || login.isPending}
        >
          {login.isPending ? (
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
          ) : null}
          {t('signIn')}
        </button>
      </form>
    </div>
  );
}
