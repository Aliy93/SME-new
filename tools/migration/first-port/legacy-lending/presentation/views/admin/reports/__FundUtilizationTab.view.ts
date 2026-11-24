import type { Day } from '#modules/lending/domain/business-date.js';
import { fundUtilizationReport } from '#modules/lending/application/reports.js';

/** Data for admin/reports/fund-utilization-tab.tsx › FundUtilizationTab (the server component's data loading). */
export async function load({
  providerId,
  from,
  to,
}: {
  providerId: string | null;
  from: Day;
  to: Day;
  currency: string;
}) {
  const rows = await fundUtilizationReport(from, to, providerId);
  return { rows };
}
