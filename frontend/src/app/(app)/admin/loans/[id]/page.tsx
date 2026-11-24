import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { LoanDetailPage } from '@/features/lending/components/loans/loan-detail-page';

export const metadata: Metadata = { title: 'Loan' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  await requireUser({ permission: 'lending.loans:read' });
  const { id } = await params;
  return <LoanDetailPage id={id} />;
}
