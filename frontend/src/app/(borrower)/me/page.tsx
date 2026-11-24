import type { Metadata } from 'next';
import { BorrowerProfilePage } from '@/features/lending/borrower/profile-page';
import { appConfig } from '@/infrastructure/config/app.config';

export const metadata: Metadata = { title: 'Me' };

export default function Page() {
  const { i18n } = appConfig;
  return (
    <BorrowerProfilePage
      locales={i18n.locales.map((code) => ({ code, label: i18n.localeLabels[code] ?? code }))}
    />
  );
}
