import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { NotificationsPage } from '@/features/lending/components/messaging/notifications-page';

export const metadata: Metadata = { title: 'SMS notifications' };

export default async function Page() {
  await requireUser({ permission: 'lending.notifications:read' });
  return <NotificationsPage />;
}
