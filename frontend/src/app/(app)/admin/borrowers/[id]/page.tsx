import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { BorrowerDetailPage } from '@/features/lending/components/borrowers/borrower-detail-page';

export const metadata: Metadata = { title: 'Borrower' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  await requireUser({ permission: 'lending.borrowers:read' });
  const { id } = await params;
  return <BorrowerDetailPage id={id} />;
}
