import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { DisbursementsPage } from '@/features/lending/components/disbursements/disbursements-page';

export const metadata: Metadata = { title: 'Disbursements' };

export default async function Page() {
  await requireUser({ permission: 'lending.disbursements:read' });
  return <DisbursementsPage />;
}
