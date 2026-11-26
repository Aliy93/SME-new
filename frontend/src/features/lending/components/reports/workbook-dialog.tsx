'use client';

import { FileSpreadsheet } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { downloadFromApi } from '@/infrastructure/api/download';
import { describeError } from '@/shared/errors/error-messages';
import { Button } from '@/shared/ui/button';
import { Checkbox } from '@/shared/ui/choice';
import { Dialog, DialogContent } from '@/shared/ui/overlay';
import { toast } from '@/shared/ui/toaster';
import { cleanQuery, lendingDownloadPath } from '../../hooks/lending-api';
import type { ReportScope } from './report-shared';

/** Every report a workbook can hold, in sheet order. */
export const WORKBOOK_REPORTS = [
  'summary',
  'loans',
  'disbursements',
  'repayments',
  'collections',
  'fund-utilization',
  'classification',
  'aging',
  'borrower-aging',
  'regulatory',
  'portfolio',
  'income',
  'products',
] as const;
type WorkbookReport = (typeof WORKBOOK_REPORTS)[number];

/** Drawn from a provider's accounts: for staff of every branch, with no branch chosen. */
const EVERY_BRANCH: readonly WorkbookReport[] = ['income', 'fund-utilization'];

/** The sheets of each tab, for "this tab only". */
const TAB_REPORTS: Record<string, readonly WorkbookReport[]> = {
  overview: ['summary'],
  loans: ['loans'],
  disbursements: ['disbursements'],
  repayments: ['repayments'],
  collections: ['collections'],
  funds: ['fund-utilization'],
  aging: ['classification', 'aging', 'borrower-aging'],
  regulatory: ['regulatory'],
  portfolio: ['portfolio'],
  income: ['income'],
  products: ['products'],
};

/**
 * Several reports as one Excel workbook, a sheet each, built on the server in
 * one request. The period, provider, branch and search on screen apply to
 * every sheet; a single tab's own filters and order go with its own export.
 */
export function WorkbookButton({
  scope,
  q,
  tab,
  everyBranch,
}: Readonly<{ scope: ReportScope; q: string; tab: string; everyBranch: boolean }>) {
  const t = useTranslations('lending.reports.workbook');
  const tr = useTranslations('lending.reports');
  const te = useTranslations('errors');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const available = WORKBOOK_REPORTS.filter((r) => everyBranch || !EVERY_BRANCH.includes(r));
  const [ticked, setTicked] = useState<readonly WorkbookReport[]>(WORKBOOK_REPORTS);
  // In sheet order whatever order they were ticked in; never one the person may not have.
  const selected = available.filter((r) => ticked.includes(r));
  const thisTab = (TAB_REPORTS[tab] ?? []).filter((r) => available.includes(r));

  const run = async () => {
    setBusy(true);
    try {
      const query = cleanQuery({ reports: selected.join(','), ...scope, q });
      await downloadFromApi(
        lendingDownloadPath('/reports/workbook'),
        new URLSearchParams(query),
        'reports.xlsx',
      );
      toast.success(t('done'));
      setOpen(false);
    } catch (error) {
      toast.error(describeError(error, te).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <FileSpreadsheet aria-hidden />
        {t('open')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={t('title')}
          description={t('description')}
          icon={<FileSpreadsheet />}
          footer={
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <span className="flex flex-wrap gap-1">
                <Button variant="ghost" size="sm" onClick={() => setTicked(available)}>
                  {t('selectAll')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setTicked([])}>
                  {t('clear')}
                </Button>
                {thisTab.length ? (
                  <Button variant="ghost" size="sm" onClick={() => setTicked(thisTab)}>
                    {t('thisTab')}
                  </Button>
                ) : null}
              </span>
              <Button onClick={() => void run()} loading={busy} disabled={selected.length === 0}>
                {t('export', { count: selected.length })}
              </Button>
            </div>
          }
        >
          <div className="grid gap-1 sm:grid-cols-2">
            {available.map((report) => (
              <label
                key={report}
                className="flex cursor-pointer items-center gap-2 rounded-control px-2 py-2 text-sm hover:bg-hover"
              >
                <Checkbox
                  checked={selected.includes(report)}
                  onCheckedChange={(on) =>
                    setTicked((prev) =>
                      on === true ? [...prev, report] : prev.filter((r) => r !== report),
                    )
                  }
                />
                {tr(`sheets.${report}`)}
              </label>
            ))}
          </div>
          {!everyBranch ? (
            <p className="mt-3 text-xs text-muted-foreground">{t('everyBranchOnly')}</p>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
