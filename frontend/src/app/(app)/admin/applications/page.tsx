import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { ApplicationsPage } from '@/features/lending/components/applications/applications-page';

export const metadata: Metadata = { title: 'Applications' };

export default async function Page() {
  await requireUser({ permission: 'lending.applications:read' });
  return <ApplicationsPage />;
}
