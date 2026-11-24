import type { Metadata } from 'next';
import { requireUser } from '@/features/auth/api/session';
import { AccountLedgerPage } from '@/features/lending/components/accounting/account-ledger-page';

export const metadata: Metadata = { title: 'Ledger account' };

export default async function Page({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  await requireUser({ permission: 'lending.accounting:read' });
  const { id } = await params;
  return <AccountLedgerPage id={id} />;
}
