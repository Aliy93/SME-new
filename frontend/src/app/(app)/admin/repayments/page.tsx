import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { RepaymentsPage } from '@/features/lending/components/repayments/repayments-page';

export const metadata: Metadata = { title: 'Repayments' };

export default async function Page() {
  await requireUser({ permission: 'lending.repayments:read' });
  return <RepaymentsPage />;
}
