import type { Day } from '#modules/lending/domain/business-date.js';
import { regulatoryReport } from '#modules/lending/application/reports.js';

const PAGE_SIZE = 50;

/** Data for admin/reports/regulatory-tab.tsx › RegulatoryTab (the server component's data loading). */
export async function load({
  providerId,
  from,
  to,
  q,
  page,
}: {
  providerId: string | null;
  from: Day;
  to: Day;
  currency: string;
  q?: string;
  page: number;
  pagerParams: Record<string, string | undefined>;
}) {
  const { rows, total, documentTypes } = await regulatoryReport(from, to, providerId, {
    q,
    skip: (page - 1) * PAGE_SIZE,
    take: PAGE_SIZE,
  });
  const columns = 22 + documentTypes.length;
  return { columns, documentTypes, rows, total };
}
