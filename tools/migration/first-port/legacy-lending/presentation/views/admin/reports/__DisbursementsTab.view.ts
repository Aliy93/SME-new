import type { Day } from '#modules/lending/domain/business-date.js';
import { disbursementsReport } from '#modules/lending/application/reports.js';

/** Data for admin/reports/disbursements-tab.tsx › DisbursementsTab (the server component's data loading). */
export async function load({
  providerId,
  from,
  to,
}: {
  providerId: string | null;
  from: Day;
  to: Day;
}) {
  const rows = await disbursementsReport(from, to, providerId);
  return { rows };
}
