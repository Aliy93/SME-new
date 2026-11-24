import { BorrowerNav } from '@/features/lending/components/borrower/borrower-nav';
import { Toaster } from '@/features/lending/components/ui/toaster';
import { loadView } from '@/features/lending/api/views';

export default async function BorrowerLayout({ children }: { children: React.ReactNode }) {
  const { openLoans, session } = await loadView('app', '_layout', {});
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col bg-background">
      {session.isTest && (
        <div className="bg-warning px-4 py-1.5 text-center text-xs font-semibold text-warning-foreground">
          Test session — repayments are simulated and recorded as TEST
        </div>
      )}

      {/*
       * No app bar: the bottom nav already reaches every screen, and on a phone
       * the space is worth more to the lender's card and products than to a
       * platform logo the borrower has already seen.
       */}
      <main className="flex-1 px-4 pb-28 pt-4">{children}</main>
      <BorrowerNav openLoans={openLoans} />
      <Toaster />
    </div>
  );
}
