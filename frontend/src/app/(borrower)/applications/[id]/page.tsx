import type { Metadata } from 'next';
import { BorrowerApplicationPage } from '@/features/lending/borrower/applications-page';

export const metadata: Metadata = { title: 'Application' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const { id } = await params;
  return <BorrowerApplicationPage id={id} />;
}
