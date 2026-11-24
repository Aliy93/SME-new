import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { LoansPage } from '@/features/lending/components/loans/loans-page';

export const metadata: Metadata = { title: 'Loans' };

export default async function Page() {
  await requireUser({ permission: 'lending.loans:read' });
  return <LoansPage />;
}
