import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { ApplicationDetailPage } from '@/features/lending/components/applications/application-detail-page';

export const metadata: Metadata = { title: 'Application' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  await requireUser({ permission: 'lending.applications:read' });
  const { id } = await params;
  return <ApplicationDetailPage id={id} />;
}
