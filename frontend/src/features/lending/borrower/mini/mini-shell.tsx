'use client';

import { ArrowLeft, FileText, HandCoins, Home, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { useBranding } from '../use-borrower-app';
import { Skeleton } from './ui';

/**
 * The borrower app's frame, as in gebeya-new's mini app: a white header that
 * stays on top (the platform's mark on the top-level screens, a back arrow and
 * a title elsewhere), the tab bar on the top-level screens, and a bar fixed to
 * the bottom for a screen's main action.
 */

export type MiniTab = 'home' | 'loans' | 'applications' | 'me';

export const MINI_TABS: ReadonlyArray<{ key: MiniTab; href: string; icon: typeof Home }> = [
  { key: 'home', href: '/home', icon: Home },
  { key: 'loans', href: '/loans', icon: HandCoins },
  { key: 'applications', href: '/applications', icon: FileText },
  { key: 'me', href: '/me', icon: UserRound },
];

function BackButton({ back }: Readonly<{ back: string }>) {
  const t = useTranslations('common');
  const router = useRouter();
  return (
    <button
      type="button"
      aria-label={t('back')}
      onClick={() => (window.history.length > 1 ? router.back() : router.push(back))}
      className="mini-pressable -ms-1 flex size-10 shrink-0 items-center justify-center rounded-full text-stone-800 hover:bg-stone-100 focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:outline-none"
    >
      <ArrowLeft className="size-5 rtl:rotate-180" aria-hidden />
    </button>
  );
}

/** The platform's logo and name over the bank's name (the top-level screens). */
function BrandBlock() {
  const tc = useTranslations('common');
  const branding = useBranding();
  return (
    <div className="flex min-w-0 items-center gap-2.5 ps-1">
      {branding.isPending ? (
        <Skeleton className="size-8 rounded-full" />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- the platform logo may be an inline data: URI
        <img
          src={branding.data?.logo || '/brand/nib-logo.png'}
          alt=""
          className="size-8 shrink-0 object-contain"
        />
      )}
      <span className="min-w-0 leading-none">
        {branding.data ? (
          <span className="block truncate text-[17px] font-extrabold tracking-tight text-stone-900">
            {branding.data.name}
          </span>
        ) : (
          <Skeleton className="h-4 w-28" />
        )}
        <span className="mt-0.5 block truncate text-[11px] text-stone-500">{tc('appTagline')}</span>
      </span>
    </div>
  );
}

export function MiniHeader({
  title,
  subtitle,
  back,
  right,
  brand,
  children,
}: Readonly<{
  title?: ReactNode;
  subtitle?: ReactNode;
  /** The page to open when there is no history to go back to. */
  back?: string;
  right?: ReactNode;
  /** Shows the platform's mark instead of a title (top-level screens). */
  brand?: boolean;
  /** A second row under the title. */
  children?: ReactNode;
}>) {
  return (
    <header className="sticky top-0 z-40 border-b border-stone-200/70 bg-white/90 pt-[env(safe-area-inset-top)] backdrop-blur-lg">
      <div className="mx-auto flex h-14 max-w-2xl items-center gap-2 px-3">
        {back ? <BackButton back={back} /> : null}
        {brand ? (
          <BrandBlock />
        ) : (
          <div className={cn('min-w-0 flex-1', !back && 'ps-1')}>
            {title ? (
              <h1 className="truncate text-[17px] leading-tight font-bold text-stone-900">
                {title}
              </h1>
            ) : null}
            {subtitle ? <p className="truncate text-xs text-stone-500">{subtitle}</p> : null}
          </div>
        )}
        {right ? <div className="ms-auto flex shrink-0 items-center gap-1">{right}</div> : null}
      </div>
      {children ? <div className="mx-auto max-w-2xl px-4 pb-3">{children}</div> : null}
    </header>
  );
}

/** The scrolling content of a screen, under its header. */
export function MiniMain({
  children,
  className,
  busy,
}: Readonly<{ children: ReactNode; className?: string; busy?: boolean }>) {
  return (
    <main
      aria-busy={busy || undefined}
      className={cn('mx-auto w-full max-w-2xl flex-1 space-y-5 px-4 pt-4 pb-6', className)}
    >
      {children}
    </main>
  );
}

/**
 * The tab bar of the top-level screens. `alert` puts "Due" on Loans: red when
 * a loan is overdue, amber when a payment falls due within days.
 */
export function MiniTabBar({
  active,
  alert,
}: Readonly<{ active: MiniTab; alert?: 'overdue' | 'due' | null }>) {
  const t = useTranslations('lending.app.nav');
  return (
    <>
      <div className="h-[calc(4.25rem+env(safe-area-inset-bottom))]" aria-hidden />
      <nav
        aria-label={t('label')}
        className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg"
      >
        <ul className="mx-auto grid max-w-2xl grid-cols-4">
          {MINI_TABS.map(({ key, href, icon: Icon }) => {
            const isActive = key === active;
            return (
              <li key={key}>
                <Link
                  href={href}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'flex h-[4.25rem] flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-deep focus-visible:ring-inset',
                    isActive ? 'text-stone-900' : 'text-stone-500',
                  )}
                >
                  <span
                    className={cn(
                      'relative flex h-8 w-14 items-center justify-center rounded-full transition-colors',
                      isActive && 'bg-gold',
                    )}
                  >
                    <Icon className="size-5" strokeWidth={isActive ? 2.25 : 1.75} aria-hidden />
                    {key === 'loans' && alert ? (
                      <span
                        className={cn(
                          'absolute -top-1 -right-1.5 rounded-full px-1.5 text-[10px] leading-4 font-bold ring-2 ring-white',
                          alert === 'overdue'
                            ? 'bg-red-600 text-white'
                            : 'bg-amber-400 text-stone-900',
                        )}
                      >
                        {t('due')}
                      </span>
                    ) : null}
                  </span>
                  {t(key)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}

/** A bar fixed to the bottom for the screen's main action (with room kept for it). */
export function ActionBar({
  children,
  spacer = 'h-28',
}: Readonly<{ children: ReactNode; spacer?: string }>) {
  return (
    <>
      <div className={spacer} aria-hidden />
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg">
        <div className="mx-auto max-w-2xl px-4 py-3">{children}</div>
      </div>
    </>
  );
}
