import type { Metadata } from 'next';
import { BorrowerLoanPage } from '@/features/lending/borrower/loan-page';

export const metadata: Metadata = { title: 'Loan' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const { id } = await params;
  return <BorrowerLoanPage id={id} />;
}
