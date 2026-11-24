import type { Day } from '#modules/lending/domain/business-date.js';
import { collectionsReport } from '#modules/lending/application/reports.js';

/** Data for admin/reports/collections-tab.tsx › CollectionsTab (the server component's data loading). */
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
  const { rows, total, byChannel } = await collectionsReport(from, to, providerId);
  return { byChannel, rows, total };
}
