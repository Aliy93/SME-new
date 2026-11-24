import type { Metadata } from 'next';
import { Prefetch } from '@/features/auth/api/prefetch';
import { loadDashboard } from '@/features/dashboard/api/dashboard.routes';
import { DashboardView } from '@/features/dashboard/components/dashboard-view';
import { dashboardQueryKey } from '@/features/dashboard/types';

export const metadata: Metadata = { title: 'Dashboard' };

export default function DashboardPage() {
  return (
    <Prefetch queries={[{ queryKey: dashboardQueryKey, queryFn: loadDashboard }]}>
      <DashboardView />
    </Prefetch>
  );
}
