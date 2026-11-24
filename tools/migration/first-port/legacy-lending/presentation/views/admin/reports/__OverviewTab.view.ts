import { type Day } from '#modules/lending/domain/business-date.js';
import { type TrendGranularity } from '#modules/lending/domain/report-helpers.js';
import {
  classificationReport,
  nplPrincipal,
  overviewReport,
  portfolioReport,
  sumClassification,
} from '#modules/lending/application/reports.js';

function periodLabel(period: string, granularity: TrendGranularity) {
  const date = new Date(`${granularity === 'day' ? period : `${period}-01`}T00:00:00Z`);
  return date.toLocaleDateString(
    'en-GB',
    granularity === 'day'
      ? { day: '2-digit', month: 'short', timeZone: 'UTC' }
      : { month: 'short', year: 'numeric', timeZone: 'UTC' },
  );
}

/** Data for admin/reports/overview-tab.tsx › OverviewTab (the server component's data loading). */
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
  const [overview, portfolio, classes] = await Promise.all([
    overviewReport(from, to, providerId),
    portfolioReport(providerId),
    classificationReport(providerId),
  ]);
  const book = portfolio.reduce(
    (t, r) => ({
      loans: t.loans + r.activeLoans,
      principal: t.principal + r.principal,
      outstanding: t.outstanding + r.totalOutstanding,
      par1: t.par1 + r.par1,
      par30: t.par30 + r.par30,
      available: t.available + (r.cash - r.reserved),
    }),
    { loans: 0, principal: 0, outstanding: 0, par1: 0, par30: 0, available: 0 },
  );
  const classification = sumClassification(classes);
  const npl = nplPrincipal(classification);
  const { disbursed, collected } = overview;
  const income = collected.interest + collected.fee + collected.penalty;
  const scope = providerId ? `&providerId=${providerId}` : '';
  const trend = overview.trend.map((p) => ({
    label: periodLabel(p.period, overview.granularity),
    disbursed: p.disbursed / 100,
    collected: p.collected / 100,
  }));
  return { book, classification, collected, disbursed, income, npl, overview, scope, trend };
}
