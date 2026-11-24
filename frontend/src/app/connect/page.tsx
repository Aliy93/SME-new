import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { ConnectPage } from '@/features/lending/borrower/connect-page';

export const metadata: Metadata = { title: 'Connecting' };

/** Only same-site paths are accepted as a place to land after connecting. */
function safeNext(value: string | string[] | undefined): string {
  return typeof value === 'string' &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.startsWith('/\\')
    ? value
    : '/home';
}

/**
 * Entry point the super app opens. The webview attaches the customer's
 * Authorization header (or, for builds that cannot, `?token=`); the page
 * exchanges it for a borrower session and lands on the requested page.
 */
export default async function Page({
  searchParams,
}: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const [headerList, params] = await Promise.all([headers(), searchParams]);
  const header = headerList.get('authorization');
  const query = typeof params.token === 'string' ? params.token : null;
  let token: string | null = null;
  if (header?.startsWith('Bearer ')) token = header;
  else if (query) token = `Bearer ${query}`;
  return (
    <ConnectPage superAppToken={params.test === '1' ? null : token} next={safeNext(params.next)} />
  );
}
