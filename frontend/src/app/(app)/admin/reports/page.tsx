import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { ReportsPage } from '@/features/lending/components/reports/reports-page';

export const metadata: Metadata = { title: 'Reports' };

export default async function Page() {
  await requireUser({ permission: 'lending.reports:read' });
  return <ReportsPage />;
}
