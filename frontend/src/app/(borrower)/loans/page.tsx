import type { Metadata } from 'next';
import { BorrowerLoansPage } from '@/features/lending/borrower/loans-page';

export const metadata: Metadata = { title: 'My loans' };

export default async function Page() {
  return <BorrowerLoansPage />;
}
