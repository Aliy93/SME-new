import Link from 'next/link';
import { toCents } from '@/features/lending/lib/money';
import { dayFromDate, formatDay } from '@/features/lending/lib/business-date';
import { LOAN_STATUSES } from '@/features/lending/lib/types';
import { PageHeader } from '@/features/lending/components/admin/page-header';
import {
  EmptyRow,
  FilterBar,
  Pager,
  TableCard,
} from '@/features/lending/components/admin/data-shell';
import { StatusBadge, statusLabel } from '@/features/lending/components/admin/status-badge';
import {
  FilterSubmit,
  SelectFilter,
  TextFilter,
} from '@/features/lending/components/admin/filters';
import { moneyCents } from '@/features/lending/components/money';
import { Button } from '@/features/lending/components/ui/button';
import { loadView, type LendingPageProps } from '@/features/lending/api/views';

export const metadata = { title: 'Loans' };

export default async function LoansPage(props: LendingPageProps) {
  const { currency, loans, page, pageSize, params, providers, total, user } = await loadView(
    'admin',
    'loans',
    props,
  );
  return (
    <>
      <PageHeader
        title="Loans"
        description="Balances are as of each loan's last accrual; open a loan to see today's figures."
        actions={
          <Button asChild variant="outline" size="sm">
            <a
              href={`/api/admin/reports/export?report=loans${params.providerId ? `&providerId=${params.providerId}` : ''}`}
            >
              Export loan book
            </a>
          </Button>
        }
      />
      <FilterBar>
        <TextFilter
          name="q"
          label="Search"
          value={params.q}
          placeholder="Loan no., phone or name"
        />
        <SelectFilter
          name="status"
          label="Status"
          value={params.status}
          options={LOAN_STATUSES.map((s) => ({ value: s, label: statusLabel(s) }))}
        />
        {!user.providerId && (
          <SelectFilter
            name="providerId"
            label="Provider"
            value={params.providerId}
            options={providers.map((p) => ({ value: p.id, label: p.name }))}
          />
        )}
        <SelectFilter
          name="overdue"
          label="Arrears"
          value={params.overdue}
          allLabel="Any"
          options={[{ value: '1', label: 'Overdue only' }]}
        />
        <FilterSubmit />
      </FilterBar>

      <TableCard>
        <table className="w-full min-w-[980px] text-sm">
          <thead className="border-b border-border bg-surface-muted/50 text-left">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Loan</th>
              <th className="px-4 py-2.5 font-semibold">Borrower</th>
              <th className="px-4 py-2.5 font-semibold">Product</th>
              <th className="px-4 py-2.5 text-right font-semibold">Principal</th>
              <th className="px-4 py-2.5 text-right font-semibold">Outstanding</th>
              <th className="px-4 py-2.5 font-semibold">Maturity</th>
              <th className="px-4 py-2.5 text-right font-semibold">DPD</th>
              <th className="px-4 py-2.5 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loans.length === 0 && <EmptyRow colSpan={8} message="No loans match." />}
            {loans.map((loan) => {
              const outstanding =
                toCents(loan.principalOutstanding) +
                toCents(loan.interestOutstanding) +
                toCents(loan.feeOutstanding) +
                toCents(loan.penaltyOutstanding) +
                toCents(loan.taxOutstanding);
              return (
                <tr key={loan.id} className="hover:bg-surface-muted/30">
                  <td className="px-4 py-2.5">
                    <Link
                      href={`/admin/loans/${loan.id}`}
                      className="font-mono font-medium text-primary hover:underline"
                    >
                      {loan.loanNumber}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5">
                    <p className="font-medium">{loan.borrower.fullName ?? '—'}</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {loan.borrower.phoneNumber}
                    </p>
                  </td>
                  <td className="px-4 py-2.5">
                    <p>{loan.product.name}</p>
                    {!user.providerId && (
                      <p className="text-xs text-muted-foreground">{loan.provider.name}</p>
                    )}
                  </td>
                  <td className="num px-4 py-2.5 text-right">
                    {moneyCents(toCents(loan.principalAmount), currency)}
                  </td>
                  <td className="num px-4 py-2.5 text-right">
                    {moneyCents(outstanding, currency)}
                  </td>
                  <td className="px-4 py-2.5">
                    {loan.maturityDate ? formatDay(dayFromDate(loan.maturityDate)) : '—'}
                  </td>
                  <td
                    className={`num px-4 py-2.5 text-right ${loan.daysPastDue > 0 ? 'font-semibold text-danger' : ''}`}
                  >
                    {loan.daysPastDue}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={loan.status} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Pager
          page={page}
          pageSize={pageSize}
          total={total}
          basePath="/admin/loans"
          params={{
            status: params.status,
            providerId: params.providerId,
            q: params.q,
            overdue: params.overdue,
          }}
        />
      </TableCard>
    </>
  );
}
