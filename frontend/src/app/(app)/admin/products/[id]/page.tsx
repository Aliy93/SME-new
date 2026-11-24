import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { ProductDetailPage } from '@/features/lending/components/products/product-detail-page';

export const metadata: Metadata = { title: 'Product' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  await requireUser({ permission: 'lending.products:read' });
  const { id } = await params;
  return <ProductDetailPage id={id} />;
}
