import { nplPrincipal } from '#modules/lending/application/reports.js';
import { type NbeClass } from '#modules/lending/domain/report-helpers.js';
import {
  agingReport,
  borrowerAgingReport,
  classificationReport,
  sumClassification,
} from '#modules/lending/application/reports.js';

const PAGE_SIZE = 50;

/** Data for admin/reports/aging-tab.tsx › AgingTab (the server component's data loading). */
export async function load({
  providerId,
  classification,
  q,
  page,
}: {
  providerId: string | null;
  currency: string;
  classification: NbeClass | null;
  q?: string;
  page: number;
  pagerParams: Record<string, string | undefined>;
}) {
  const [classes, buckets, borrowers] = await Promise.all([
    classificationReport(providerId),
    agingReport(providerId),
    borrowerAgingReport(providerId, { classification, q }),
  ]);
  const totals = sumClassification(classes);
  const bucketTotal = buckets.reduce(
    (t, r) => ({
      loans: t.loans + r.loans,
      principal: t.principal + r.principal,
      outstanding: t.outstanding + r.totalOutstanding,
    }),
    { loans: 0, principal: 0, outstanding: 0 },
  );
  const shown = borrowers.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const classRows =
    classes.length > 1
      ? [...classes, { providerId: 'total', providerName: 'Total', ...totals }]
      : classes;
  const nplByProvider = Object.fromEntries(classRows.map((r) => [r.providerId, nplPrincipal(r)]));
  return { borrowers, bucketTotal, buckets, classRows, nplByProvider, shown };
}
