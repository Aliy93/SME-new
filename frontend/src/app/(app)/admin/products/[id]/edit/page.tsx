import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { ProductEditorPage } from '@/features/lending/components/products/product-editor-page';

export const metadata: Metadata = { title: 'Edit product' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  await requireUser({ permission: 'lending.products:update' });
  const { id } = await params;
  return <ProductEditorPage id={id} />;
}
