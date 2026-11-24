import type { Metadata } from 'next';
import { BorrowerHomePage } from '@/features/lending/borrower/home-page';

export const metadata: Metadata = { title: 'Home' };

export default async function Page() {
  return <BorrowerHomePage />;
}
