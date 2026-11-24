import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { DocumentDetailPage } from '@/features/lending/components/documents/document-detail-page';

export const metadata: Metadata = { title: 'Document' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  await requireUser({ permission: 'lending.documents:read' });
  const { id } = await params;
  return <DocumentDetailPage id={id} />;
}
