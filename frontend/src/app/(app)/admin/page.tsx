import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { LendingDashboardPage } from '@/features/lending/components/dashboard/dashboard-page';

export const metadata: Metadata = { title: 'Lending dashboard' };

export default async function Page() {
  await requireUser({ permission: 'lending.dashboard:read' });
  return <LendingDashboardPage />;
}
