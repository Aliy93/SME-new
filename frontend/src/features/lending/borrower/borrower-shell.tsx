'use client';

import { FlaskConical } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { FormatValuesProvider } from '@/features/settings/hooks/use-settings';
import type { SettingValue } from '@/features/settings/types';
import { isDueSoon } from './borrower-logic';
import { MINI_TABS, MiniTabBar } from './mini/mini-shell';
import { PaymentWatcher } from './payment-watch';
import { useBranding, useHome, useMe } from './use-borrower-app';

/** Until the branding arrives the money format's defaults apply. */
const NO_FORMAT_VALUES: Record<string, SettingValue> = {};

/**
 * The borrower app's frame, in the look of gebeya-new's mini app: the warm
 * page, the test-session banner, and the tab bar on the four top-level
 * screens. A loan, an application or a product opens full screen with its
 * own back arrow, and its main action in a bar at the bottom.
 */
export function BorrowerShell({ children }: Readonly<{ children: ReactNode }>) {
  const t = useTranslations('lending.app');
  const pathname = usePathname();
  const me = useMe();
  // The bank's money format: a borrower cannot read the staff settings.
  const branding = useBranding();
  // The same query as the home page (cached and shared), read once by this layout.
  const home = useHome();
  const loans = home.data?.loans ?? [];
  const alert = loans.some((l) => l.daysPastDue > 0) ? 'overdue' : isDueSoon(loans) ? 'due' : null;
  const tab = MINI_TABS.find((item) => item.href === pathname);
  return (
    <FormatValuesProvider value={branding.data?.formats ?? NO_FORMAT_VALUES}>
      <div className="mini-app flex min-h-dvh flex-col">
        {me.data?.isTest ? (
          <p
            role="note"
            className="flex items-center justify-center gap-1.5 bg-amber-100 px-4 py-1.5 text-center text-xs font-semibold text-amber-900"
          >
            <FlaskConical className="size-3.5 shrink-0" aria-hidden />
            {t('testSession')}
          </p>
        ) : null}
        <div className="flex flex-1 flex-col">{children}</div>
        {tab ? <MiniTabBar active={tab.key} alert={alert} /> : null}
        {/* A wallet payment refreshes the figures when it lands, whichever screen is open. */}
        <PaymentWatcher />
      </div>
    </FormatValuesProvider>
  );
}
