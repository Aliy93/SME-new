import type { Day } from '#modules/lending/domain/business-date.js';
import { incomeReport } from '#modules/lending/application/reports.js';

/** Data for admin/reports/income-tab.tsx › IncomeTab (the server component's data loading). */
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
  const rows = await incomeReport(from, to, providerId);
  return { rows };
}
