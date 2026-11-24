import type { Metadata } from 'next';
import { ApplyPage } from '@/features/lending/borrower/apply-page';

export const metadata: Metadata = { title: 'Apply' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const { id } = await params;
  return <ApplyPage id={id} />;
}
