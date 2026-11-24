import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { CreditScoringPage } from '@/features/lending/components/scoring/credit-scoring-page';

export const metadata: Metadata = { title: 'Credit scoring' };

export default async function Page() {
  await requireUser({ permission: 'lending.credit-scoring:read' });
  return <CreditScoringPage />;
}
