import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { TaxesPage } from '@/features/lending/components/taxes/taxes-page';

export const metadata: Metadata = { title: 'Taxes' };

export default async function Page() {
  await requireUser({ permission: 'lending.taxes:read' });
  return <TaxesPage />;
}
