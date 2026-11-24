import { HomeClient } from '@/features/lending/components/borrower/home-client';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Home' };

/**
 * The borrower's home screen.
 *
 * Everything that does not depend on scoring is rendered here — the lenders,
 * the loans being carried, the applications waiting — so the screen is useful
 * before any credit check has run. Limits and per-product decisions are the
 * slow part (they read provisioned data and, for some lenders, the borrower's
 * bank statement), so they are fetched per lender from the client once the
 * shell is on screen.
 */
export default async function BorrowerHome(props: LendingPageProps) {
  const { accounts, borrower, lender, loans, pending, rail, settings } = await loadView(
    'app',
    'home',
    props,
  );
  return (
    <HomeClient
      providers={rail}
      loans={loans}
      pending={pending}
      accounts={accounts}
      holderName={borrower.fullName ?? borrower.phoneNumber}
      currency={String(settings['platform.currency'] || 'ETB')}
      isNpl={borrower.isNpl}
      supportPhone={String(settings['platform.supportPhone'] || '')}
      initialProviderId={rail.some((p) => p.id === lender) ? (lender as string) : null}
    />
  );
}
