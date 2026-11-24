import { headers } from 'next/headers';
import { LogoMark } from '@/features/lending/components/icons';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';
import { ConnectClient } from './connect-client';
import { TestLoginForm } from './test-login-form';

export const metadata = { title: 'Connecting' };

/** Only same-site paths are accepted as a place to land after connecting. */
function safeNext(value: string | string[] | undefined) {
  return typeof value === 'string' &&
    value.startsWith('/') &&
    !value.startsWith('//') &&
    !value.startsWith('/\\')
    ? value
    : '/home';
}

/**
 * Entry point the super app opens. The webview attaches the customer's
 * Authorization header (or, for builds that cannot, `?token=`); the client
 * exchanges it for a borrower session and lands on the requested page.
 */
export default async function ConnectPage(props: LendingPageProps) {
  const [headerList, params, view] = await Promise.all([
    headers(),
    props.searchParams ?? Promise.resolve({} as Record<string, string | string[] | undefined>),
    loadView('app', 'connect', {}),
  ]);
  const { brand, logo, testEnabled } = view as {
    brand: string;
    logo: string | null;
    testEnabled: boolean;
  };
  const authHeader = headerList.get('authorization');
  const queryToken = typeof params.token === 'string' ? params.token : null;
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader
    : queryToken
      ? `Bearer ${queryToken}`
      : null;
  const next = safeNext(params.next);

  if (token && params.test !== '1') {
    return <ConnectClient superAppToken={token} next={next} brand={brand} />;
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center text-center">
          <LogoMark src={logo} className="h-12 w-12" />
          <h1 className="mt-3 text-lg font-semibold">Open {brand} from the super app</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            We use your super-app account to identify you, find your bank accounts and collect
            repayments from your wallet.
          </p>
        </div>
        {testEnabled && <TestLoginForm next={next} />}
      </div>
    </main>
  );
}
