import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { DocumentTypesPage } from '@/features/lending/components/document-types/document-types-page';

export const metadata: Metadata = { title: 'Document types' };

export default async function Page() {
  await requireUser({ permission: 'lending.document-types:read' });
  return <DocumentTypesPage />;
}
