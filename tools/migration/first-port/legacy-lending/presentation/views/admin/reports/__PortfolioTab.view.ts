import { portfolioReport } from '#modules/lending/application/reports.js';

/** Data for admin/reports/portfolio-tab.tsx › PortfolioTab (the server component's data loading). */
export async function load({ providerId }: { providerId: string | null; currency: string }) {
  const rows = await portfolioReport(providerId);
  return { rows };
}
