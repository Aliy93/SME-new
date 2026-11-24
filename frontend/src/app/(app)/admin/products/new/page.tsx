import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { ProductEditorPage } from '@/features/lending/components/products/product-editor-page';

export const metadata: Metadata = { title: 'New product' };

export default async function Page() {
  await requireUser({ permission: 'lending.products:create' });
  return <ProductEditorPage />;
}
