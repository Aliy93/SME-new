import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { BlankLayout } from '@/shared/layouts/layouts';
import { Button } from '@/shared/ui/button';
import { ErrorState } from '@/shared/ui/feedback';

export default async function NotFound() {
  const t = await getTranslations();
  return (
    <BlankLayout>
      <ErrorState
        title={t('errors.notFoundTitle')}
        description={t('errors.notFoundDescription')}
        action={
          <Button asChild>
            <Link href="/dashboard">{t('common.goHome')}</Link>
          </Button>
        }
      />
    </BlankLayout>
  );
}
