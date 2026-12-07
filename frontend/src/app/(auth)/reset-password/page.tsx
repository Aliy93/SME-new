import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import {
  InvalidResetLink,
  ResetPasswordForm,
} from '@/features/auth/components/reset-password-form';
import { backend } from '@/infrastructure/api/backend';
import { appConfig } from '@/infrastructure/config/app.config';

// The token is in the URL: never send this address to other sites.
export const metadata: Metadata = { title: 'Choose a new password', referrer: 'no-referrer' };

const TOKEN = /^[A-Za-z0-9_-]{20,128}$/;

/**
 * Asks the backend whether the link still works, so a used or expired link is
 * said to be one before a new password is typed. When the backend cannot be
 * asked, the form is shown and the reset itself answers.
 */
async function linkWorks(token: string): Promise<boolean> {
  try {
    const { data } = await backend().post<{ usable: boolean }>('/auth/password/reset/check', {
      token,
    });
    return data.usable;
  } catch {
    return true;
  }
}

/** Self-service password reset, step 2: opened from the e-mailed link. */
export default async function ResetPasswordPage({
  searchParams,
}: Readonly<{
  searchParams: Promise<{ token?: string }>;
}>) {
  const t = await getTranslations('auth.reset');
  const { token } = await searchParams;
  const usable = !!token && TOKEN.test(token) && (await linkWorks(token));
  return (
    <>
      <h1 className="mb-3 text-center text-[22px] leading-tight font-bold">{t('title')}</h1>
      {usable ? (
        <ResetPasswordForm token={token} credentialStorage={appConfig.auth.credentialStorage} />
      ) : (
        <InvalidResetLink />
      )}
    </>
  );
}
