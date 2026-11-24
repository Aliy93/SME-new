import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { AccountingPage } from '@/features/lending/components/accounting/accounting-page';

export const metadata: Metadata = { title: 'Accounting' };

export default async function Page() {
  await requireUser({ permission: 'lending.accounting:read' });
  return <AccountingPage />;
}
