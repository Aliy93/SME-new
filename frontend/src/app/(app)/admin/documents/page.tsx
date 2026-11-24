import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { DocumentsPage } from '@/features/lending/components/documents/documents-page';

export const metadata: Metadata = { title: 'Documents' };

export default async function Page() {
  await requireUser({ permission: 'lending.documents:read' });
  return <DocumentsPage />;
}
