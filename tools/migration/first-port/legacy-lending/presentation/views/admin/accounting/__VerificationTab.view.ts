import { verifyLedger } from '#modules/lending/application/accounting/ledger.js';

/** Data for admin/accounting/page.tsx › VerificationTab (the server component's data loading). */
export async function load({ providerId }: { providerId: string; currency: string }) {
  const checks = await verifyLedger(providerId);
  const failed = checks.filter((c) => !c.ok).length;
  return { checks, failed };
}
