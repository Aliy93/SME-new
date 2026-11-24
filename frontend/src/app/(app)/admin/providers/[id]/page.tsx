import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { ProviderDetailPage } from '@/features/lending/components/providers/provider-detail-page';

export const metadata: Metadata = { title: 'Provider' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  await requireUser({ permission: 'lending.providers:read' });
  const { id } = await params;
  return <ProviderDetailPage id={id} />;
}
