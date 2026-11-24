'use client';

import { FileText, Home, Landmark, User } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { cn } from '@/shared/lib/cn';
import { daysBetween } from './borrower-format';
import { useHome, useMe } from './use-borrower-app';

const TABS = [
  { href: '/home', key: 'home', icon: Home },
  { href: '/loans', key: 'loans', icon: Landmark },
  { href: '/applications', key: 'applications', icon: FileText },
  { href: '/me', key: 'me', icon: User },
] as const;

/**
 * The borrower app's frame: a phone-width column, the test-session banner,
 * and the bottom navigation (with a count of open loans).
 */
export function BorrowerShell({ children }: Readonly<{ children: ReactNode }>) {
  const t = useTranslations('lending.app');
  const pathname = usePathname();
  const me = useMe();
  const home = useHome();
  // Something to act on, not a count that is always there: overdue, or due within three days.
  const dueSoon = (home.data?.loans ?? []).some(
    (l) =>
      l.daysPastDue > 0 ||
      (l.nextInstallment !== null && daysBetween(l.asOf, l.nextInstallment.dueDate) <= 3),
  );
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col bg-background">
      {me.data?.isTest ? (
        <p className="bg-warning px-4 py-1.5 text-center text-xs font-semibold text-warning-foreground">
          {t('testSession')}
        </p>
      ) : null}
      <main className="flex-1 px-4 pt-4 pb-28">{children}</main>
      <nav
        aria-label={t('nav.label')}
        className="fixed inset-x-0 bottom-0 z-30 mx-auto grid max-w-md grid-cols-4 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]"
      >
        {TABS.map(({ href, key, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium',
                active ? 'text-primary-text' : 'text-muted-foreground',
              )}
            >
              <Icon className="size-5" aria-hidden />
              {t(`nav.${key}`)}
              {key === 'loans' && dueSoon ? (
                <span className="absolute top-1 right-[26%] rounded-pill bg-warning px-1.5 text-[10px] leading-4 font-bold text-warning-foreground">
                  {t('nav.due')}
                </span>
              ) : null}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
