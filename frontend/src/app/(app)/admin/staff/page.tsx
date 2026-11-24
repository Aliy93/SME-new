import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { StaffPage } from '@/features/lending/components/staff/staff-page';

export const metadata: Metadata = { title: 'Lending staff' };

export default async function Page() {
  await requireUser({ permission: 'users:read' });
  return <StaffPage />;
}
