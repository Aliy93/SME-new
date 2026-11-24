import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { ProvidersPage } from '@/features/lending/components/providers/providers-page';

export const metadata: Metadata = { title: 'Providers' };

export default async function Page() {
  await requireUser({ permission: 'lending.providers:read' });
  return <ProvidersPage />;
}
