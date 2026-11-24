import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { BorrowersPage } from '@/features/lending/components/borrowers/borrowers-page';

export const metadata: Metadata = { title: 'Borrowers' };

export default async function Page() {
  await requireUser({ permission: 'lending.borrowers:read' });
  return <BorrowersPage />;
}
