import { prisma } from '#modules/lending/infrastructure/db.js';
import { getCurrentUser } from '#modules/lending/presentation/views/view-context.js';
import { getSettings } from '#modules/lending/application/settings.js';
import { hasPermission } from '#modules/lending/domain/access/permissions.js';
import {
  dateFromDay,
  dayFromDate,
  dayToIso,
  isoToDay,
  today,
} from '#modules/lending/domain/business-date.js';
import { toCents } from '#modules/lending/domain/money.js';
import {
  loanStatusSummary,
  portfolioReport,
  productPerformanceReport,
} from '#modules/lending/application/reports.js';

type AttentionIcon = 'ClipboardList' | 'FileCheck2' | 'CheckSquare' | 'AlertTriangle' | 'Send';

/** Data for admin/page.tsx (the server component's data loading). */
export async function load({ searchParams }: { searchParams: Promise<{ providerId?: string }> }) {
  const user = (await getCurrentUser({ allowRefresh: false }))!;
  const params = await searchParams;
  const providers = user.providerId
    ? []
    : await prisma.loanProvider.findMany({
        select: { id: true, name: true },
        orderBy: { displayOrder: 'asc' },
      });
  const providerId =
    user.providerId ?? providers.find((p) => p.id === params.providerId)?.id ?? null;
  const scope = providerId ? { providerId } : {};
  const scopeQuery = !user.providerId && providerId ? `providerId=${providerId}` : '';
  const settings = await getSettings();
  const currency = String(settings['platform.currency'] || 'ETB');
  const T = today();
  const monthStart = isoToDay(`${dayToIso(T).slice(0, 8)}01`);
  const chartStart = T - 13;
  const [
    portfolio,
    submitted,
    pendingApprovals,
    unknownDisbursements,
    queuedDisbursements,
    disbursedRecent,
    collectedRecent,
    ledgerTotals,
    pendingDocuments,
    lentToDate,
    borrowersServed,
    fundAccounts,
    statuses,
    products,
  ] = await Promise.all([
    portfolioReport(providerId),
    prisma.loanApplication.count({ where: { status: 'SUBMITTED', ...scope } }),
    prisma.pendingChange.count({
      where: { status: 'PENDING', NOT: { createdById: user.id }, ...scope },
    }),
    prisma.disbursementAttempt.count({ where: { status: { in: ['UNKNOWN'] }, loan: scope } }),
    prisma.disbursementAttempt.count({
      where: { status: 'PENDING', loan: { status: 'PENDING_DISBURSEMENT', ...scope } },
    }),
    prisma.loan.findMany({
      where: { disbursementDate: { gte: dateFromDay(Math.min(chartStart, monthStart)) }, ...scope },
      select: { disbursementDate: true, principalAmount: true },
    }),
    prisma.repayment.findMany({
      where: {
        status: 'POSTED',
        valueDate: { gte: dateFromDay(Math.min(chartStart, monthStart)) },
        loan: scope,
      },
      select: {
        valueDate: true,
        amount: true,
        principalPortion: true,
        interestPortion: true,
        feePortion: true,
        penaltyPortion: true,
        taxPortion: true,
        excessPortion: true,
      },
    }),
    prisma.ledgerLine.aggregate({
      where: providerId ? { account: { providerId } } : {},
      _sum: { debit: true, credit: true },
    }),
    // What this user may decide: the bank's documents for bank staff, their own provider's for provider staff.
    prisma.borrowerDocument.count({
      where: { status: 'PENDING', providerId: user.providerId ?? null },
    }),
    prisma.loan.aggregate({
      where: { ...scope, disbursementDate: { not: null } },
      _sum: { principalAmount: true },
      _count: { _all: true },
    }),
    prisma.borrower.count({
      where: { loans: { some: { ...scope, disbursementDate: { not: null } } } },
    }),
    prisma.ledgerAccount.groupBy({
      by: ['systemKey'],
      where: { systemKey: { in: ['CAPITAL', 'TAX_PAYABLE', 'TAX_RECEIVABLE'] }, ...scope },
      _sum: { balance: true },
    }),
    loanStatusSummary(providerId),
    productPerformanceReport(providerId),
  ]);
  const totals = portfolio.reduce(
    (t, r) => ({
      loans: t.loans + r.activeLoans,
      principal: t.principal + r.principal,
      interest: t.interest + r.interest,
      fee: t.fee + r.fee,
      penalty: t.penalty + r.penalty,
      tax: t.tax + r.tax,
      outstanding: t.outstanding + r.totalOutstanding,
      overduePrincipal: t.overduePrincipal + r.overduePrincipal,
      par30: t.par30 + r.par30,
      par1: t.par1 + r.par1,
      npl: t.npl + r.nplBorrowers,
      available: t.available + (r.cash - r.reserved),
    }),
    {
      loans: 0,
      principal: 0,
      interest: 0,
      fee: 0,
      penalty: 0,
      tax: 0,
      outstanding: 0,
      overduePrincipal: 0,
      par30: 0,
      par1: 0,
      npl: 0,
      available: 0,
    },
  );
  const fund = (key: string) =>
    toCents(fundAccounts.find((a) => a.systemKey === key)?._sum.balance);
  const capital = fund('CAPITAL');
  const taxPayable = fund('TAX_PAYABLE');
  const taxCollectedUnremitted = taxPayable - fund('TAX_RECEIVABLE');
  const series = new Map<number, { disbursed: number; collected: number }>();
  let disbursedToday = 0;
  let disbursedMonth = 0;
  let collectedToday = 0;
  const month = { amount: 0, principal: 0, interest: 0, fee: 0, penalty: 0, tax: 0, excess: 0 };
  for (const loan of disbursedRecent) {
    const day = dayFromDate(loan.disbursementDate!);
    const cents = toCents(loan.principalAmount);
    if (day === T) disbursedToday += cents;
    if (day >= monthStart) disbursedMonth += cents;
    if (day >= chartStart) {
      const point = series.get(day) ?? { disbursed: 0, collected: 0 };
      point.disbursed += cents;
      series.set(day, point);
    }
  }
  for (const r of collectedRecent) {
    const day = dayFromDate(r.valueDate);
    const cents = toCents(r.amount);
    if (day === T) collectedToday += cents;
    if (day >= monthStart) {
      month.amount += cents;
      month.principal += toCents(r.principalPortion);
      month.interest += toCents(r.interestPortion);
      month.fee += toCents(r.feePortion);
      month.penalty += toCents(r.penaltyPortion);
      month.tax += toCents(r.taxPortion);
      month.excess += toCents(r.excessPortion);
    }
    if (day >= chartStart) {
      const point = series.get(day) ?? { disbursed: 0, collected: 0 };
      point.collected += cents;
      series.set(day, point);
    }
  }
  const chart = Array.from({ length: 14 }, (_, i) => {
    const day = chartStart + i;
    const point = series.get(day) ?? { disbursed: 0, collected: 0 };
    return {
      date: dayToIso(day),
      disbursed: point.disbursed / 100,
      collected: point.collected / 100,
    };
  });
  const statusTotal = statuses.reduce((sum, s) => sum + s.loans, 0);
  const balanced = toCents(ledgerTotals._sum.debit) === toCents(ledgerTotals._sum.credit);
  const canSeeAccounting = hasPermission(user, 'accounting', 'read');
  const canSeeReports = hasPermission(user, 'reports', 'read');
  const attention = [
    submitted > 0 && hasPermission(user, 'applications', 'read')
      ? {
          href: '/admin/applications',
          text: `${submitted} application(s) waiting for review`,
          icon: 'ClipboardList',
        }
      : null,
    pendingDocuments > 0 && hasPermission(user, 'documents', 'read')
      ? {
          href: '/admin/documents',
          text: `${pendingDocuments} borrower document(s) waiting for review — borrowers cannot apply until they are approved`,
          icon: 'FileCheck2',
        }
      : null,
    pendingApprovals > 0 && hasPermission(user, 'approvals', 'read')
      ? {
          href: '/admin/approvals',
          text: `${pendingApprovals} change(s) waiting for approval`,
          icon: 'CheckSquare',
        }
      : null,
    unknownDisbursements > 0 && hasPermission(user, 'disbursements', 'read')
      ? {
          href: '/admin/disbursements?status=UNKNOWN',
          text: `${unknownDisbursements} disbursement(s) with an unknown outcome — check core banking`,
          icon: 'AlertTriangle',
        }
      : null,
    queuedDisbursements > 0 && hasPermission(user, 'disbursements', 'read')
      ? {
          href: '/admin/disbursements?status=PENDING',
          text: `${queuedDisbursements} disbursement(s) queued`,
          icon: 'Send',
        }
      : null,
  ].filter((x): x is { href: string; text: string; icon: AttentionIcon } => Boolean(x));
  return {
    T,
    attention,
    balanced,
    borrowersServed,
    canSeeAccounting,
    canSeeReports,
    capital,
    chart,
    collectedToday,
    currency,
    disbursedMonth,
    disbursedToday,
    lentToDate,
    month,
    monthStart,
    portfolio,
    products,
    providerId,
    providers,
    scopeQuery,
    statusTotal,
    statuses,
    taxCollectedUnremitted,
    taxPayable,
    totals,
  };
}
