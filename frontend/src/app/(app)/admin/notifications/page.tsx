import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { NotificationsPage } from '@/features/lending/components/messaging/notifications-page';

export const metadata: Metadata = { title: 'SMS notifications' };

export default async function Page() {
  await requireUser({
    anyOf: ['lending.notifications:read', 'lending.notifications.campaigns:read'],
  });
  return <NotificationsPage />;
}
