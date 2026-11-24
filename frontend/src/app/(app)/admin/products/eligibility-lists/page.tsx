import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { EligibilityListsPage } from '@/features/lending/components/products/eligibility-lists-page';

export const metadata: Metadata = { title: 'Customer lists' };

export default async function Page() {
  await requireUser({ permission: 'lending.products:read' });
  return <EligibilityListsPage />;
}
