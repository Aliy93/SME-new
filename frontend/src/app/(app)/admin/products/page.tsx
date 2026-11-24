import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { ProductsPage } from '@/features/lending/components/products/products-page';

export const metadata: Metadata = { title: 'Products' };

export default async function Page() {
  await requireUser({ permission: 'lending.products:read' });
  return <ProductsPage />;
}
