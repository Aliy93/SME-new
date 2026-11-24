import type { Metadata } from 'next';
import { BorrowerApplicationsPage } from '@/features/lending/borrower/applications-page';

export const metadata: Metadata = { title: 'My applications' };

export default async function Page() {
  return <BorrowerApplicationsPage />;
}
